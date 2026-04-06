import { createAppAuth } from '@octokit/auth-app';
import { Octokit } from '@octokit/core';
import { CORRELATION_ID_HEADER, TypedConsumer, TypedProducer } from '@prismai/event-bus';
import {
  createServiceLogger,
  createReviewCache,
  createGracefulShutdownController,
  createStandaloneMetricsServer,
  getActiveLogContext,
  getEnv,
  initTracing,
  shutdownTracing,
  type DiffContext,
  type ReviewCache,
  type ReviewCompletedCacheEnvelope,
  type WebhookEvent
} from '@prismai/shared';
import { Kafka } from 'kafkajs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient, type RedisClientType } from 'redis';

import { chunkDiffContextByTokenBudget } from './chunking.js';
import { createDiffContextFromWebhook } from './unified-diff.js';
export * from './chunking.js';
export * from './unified-diff.js';

export const loadDiffExtractorEnv = () => getEnv();

type WebhookTopicMap = Record<string, WebhookEvent>;
type AnalyticsPayload = Record<string, string | number | boolean | null>;
type DiffExtractorProducerTopics = Record<string, ReviewRequestedEvent | ReviewCompletedEvent | AnalyticsPayload>;

export interface ReviewRequestedEvent {
  eventId: string;
  repositoryFullName: string;
  pullRequestNumber: number;
  baseSha: string;
  headSha: string;
  diffHash: string;
  diffContexts: DiffContext[];
  requestedAt: string;
}

export interface ReviewCompletedEvent extends ReviewCompletedCacheEnvelope {
  eventId: string;
  repositoryFullName: string;
  pullRequestNumber: number;
  baseSha: string;
  headSha: string;
  diffHash: string;
  completedAt: string;
  cacheHit: true;
}

export interface PullRequestDiffFetcher {
  fetch(event: WebhookEvent): Promise<string>;
}

export interface DiffExtractorServiceOptions {
  consumer?: TypedConsumer<WebhookTopicMap>;
  producer?: TypedProducer<DiffExtractorProducerTopics>;
  diffFetcher?: PullRequestDiffFetcher;
  onDiffContext?: (context: DiffContext) => Promise<void> | void;
  reviewCache?: ReviewCache;
  redisClient?: RedisClientType;
}

const normalizePrivateKey = (value: string): string => value.replace(/\\n/g, '\n');

const buildHashableDiffChunks = (contexts: DiffContext[]): unknown =>
  contexts.map((context) => ({
    files: context.files.map((file) => ({
      path: file.path,
      ...(file.previousPath ? { previousPath: file.previousPath } : {}),
      changeType: file.changeType,
      additions: file.additions,
      deletions: file.deletions,
      ...(file.patch ? { patch: file.patch } : {}),
      ...(file.hunks
        ? {
            hunks: file.hunks.map((hunk) => ({
              header: hunk.header,
              oldStart: hunk.oldStart,
              oldLines: hunk.oldLines,
              newStart: hunk.newStart,
              newLines: hunk.newLines,
              lines: hunk.lines.map((line) => ({
                type: line.type,
                content: line.content,
                ...(line.oldLineNumber !== undefined ? { oldLineNumber: line.oldLineNumber } : {}),
                ...(line.newLineNumber !== undefined ? { newLineNumber: line.newLineNumber } : {})
              }))
            }))
          }
        : {})
    }))
  }));

const computeDiffHash = (context: DiffContext, diffContexts: DiffContext[]): string =>
  createHash('sha256')
    .update(
      JSON.stringify({
        baseSha: context.baseSha,
        headSha: context.headSha,
        diffContexts: buildHashableDiffChunks(diffContexts)
      })
    )
    .digest('hex');

const isForcedPullRequestUpdate = (event: WebhookEvent): boolean =>
  event.eventType === 'pull_request' && event.action === 'synchronize' && event.forced === true;

export const createGitHubPullRequestDiffFetcher = (): PullRequestDiffFetcher => {
  const env = loadDiffExtractorEnv();
  const octokit = new Octokit({
    authStrategy: createAppAuth,
    auth: {
      appId: env.GITHUB_APP_ID,
      privateKey: normalizePrivateKey(env.GITHUB_APP_PRIVATE_KEY),
      installationId: env.GITHUB_INSTALLATION_ID
    }
  });

  return {
    async fetch(event: WebhookEvent): Promise<string> {
      if (event.eventType !== 'pull_request') {
        throw new Error(`Unsupported webhook event type "${event.eventType}".`);
      }

      const response = await octokit.request('GET /repos/{owner}/{repo}/pulls/{pull_number}', {
        owner: event.repository.owner,
        repo: event.repository.name,
        pull_number: event.pullRequest.number,
        mediaType: {
          format: 'diff'
        }
      });

      if (typeof response.data !== 'string') {
        throw new Error('GitHub API did not return unified diff content.');
      }

      return response.data;
    }
  };
};

export class DiffExtractorService {
  private readonly env = loadDiffExtractorEnv();
  private readonly logger = createServiceLogger('diff_extractor', this.env.LOG_LEVEL);
  private readonly consumer: TypedConsumer<WebhookTopicMap>;
  private readonly producer: TypedProducer<DiffExtractorProducerTopics>;
  private readonly diffFetcher: PullRequestDiffFetcher;
  private readonly onDiffContext: (context: DiffContext) => Promise<void> | void;
  private readonly reviewCache: ReviewCache;
  private readonly redisClient?: RedisClientType;
  private readonly latestDiffHashByPullRequest = new Map<string, string>();

  public constructor(options: DiffExtractorServiceOptions = {}) {
    const kafka = new Kafka({
      clientId: `${this.env.KAFKA_CLIENT_ID}-diff-extractor`,
      brokers: this.env.KAFKA_BROKERS.split(',').map((broker) => broker.trim())
    });
    this.consumer =
      options.consumer ??
      new TypedConsumer<WebhookTopicMap>(kafka.consumer({ groupId: `${this.env.KAFKA_GROUP_ID}-diff-extractor` }));
    this.producer = options.producer ?? new TypedProducer<DiffExtractorProducerTopics>(kafka.producer());
    this.diffFetcher = options.diffFetcher ?? createGitHubPullRequestDiffFetcher();
    this.onDiffContext = options.onDiffContext ?? (() => undefined);
    if (options.reviewCache) {
      this.reviewCache = options.reviewCache;
      this.redisClient = undefined;
    } else {
      const redisClient = options.redisClient ?? createClient({ url: this.env.REDIS_URL });
      this.redisClient = redisClient;
      this.reviewCache = createReviewCache(redisClient);
    }
  }

  public async start(): Promise<void> {
    await Promise.all([
      this.consumer.connect(),
      this.producer.connect(),
      this.redisClient ? this.redisClient.connect() : Promise.resolve()
    ]);
    await this.consumer.subscribe(this.env.KAFKA_TOPIC_PR_CREATED);
    await this.consumer.subscribe(this.env.KAFKA_TOPIC_PR_UPDATED);

    await this.consumer.run({
      handlers: {
        [this.env.KAFKA_TOPIC_PR_CREATED]: ({ message, correlationId }) =>
          this.handleWebhookEvent(message, correlationId),
        [this.env.KAFKA_TOPIC_PR_UPDATED]: ({ message, correlationId }) =>
          this.handleWebhookEvent(message, correlationId)
      }
    });
  }

  public async stop(): Promise<void> {
    await Promise.all([
      this.consumer.disconnect(),
      this.producer.disconnect(),
      this.redisClient ? this.redisClient.disconnect() : Promise.resolve()
    ]);
  }

  private async handleWebhookEvent(
    event: WebhookEvent,
    correlationId: string | null = null
  ): Promise<void> {
    if (event.eventType !== 'pull_request') {
      return;
    }

    const diff = await this.diffFetcher.fetch(event);
    const context = createDiffContextFromWebhook(event, diff);
    const diffContexts = chunkDiffContextByTokenBudget(context).map((chunk) => chunk.context);
    const diffHash = computeDiffHash(context, diffContexts);
    const pullRequestKey = `${event.repository.id}:${event.pullRequest.number}`;
    const previousDiffHash = this.latestDiffHashByPullRequest.get(pullRequestKey);
    const messageKey = String(event.repository.id);

    if (isForcedPullRequestUpdate(event)) {
      const hashesToInvalidate = new Set<string>([diffHash]);
      if (previousDiffHash !== undefined) {
        hashesToInvalidate.add(previousDiffHash);
      }
      await Promise.all(Array.from(hashesToInvalidate, (hash) => this.reviewCache.invalidate(hash)));
    }

    this.latestDiffHashByPullRequest.set(pullRequestKey, diffHash);

    const cacheEntry = await this.reviewCache.get(diffHash);

    if (cacheEntry) {
      const completedAt = new Date().toISOString();
      const reviewCompletedEvent: ReviewCompletedEvent = {
        eventId: event.eventId,
        repositoryFullName: context.repositoryFullName,
        pullRequestNumber: context.pullRequestNumber,
        baseSha: context.baseSha,
        headSha: context.headSha,
        diffHash,
        completedAt,
        cacheHit: true,
        ...cacheEntry
      };

      await this.producer.send({
        topic: this.env.KAFKA_TOPIC_REVIEW_COMPLETED,
        key: messageKey,
        message: reviewCompletedEvent,
        ...(correlationId
          ? {
              headers: {
                [CORRELATION_ID_HEADER]: correlationId
              }
            }
          : {})
      });

      const cacheHitEvent: AnalyticsPayload = {
        event_time: completedAt,
        event_id: `${event.eventId}:cache_hit`,
        repo_id: event.repository.id,
        repo_owner: event.repository.owner,
        repo_name: event.repository.name,
        pr_number: event.pullRequest.number,
        event_type: 'cache_hit',
        operation: 'review_completed_published_from_cache',
        kafka_topic: this.env.KAFKA_TOPIC_REVIEW_COMPLETED,
        diff_hash: diffHash,
        cache_hit: true
      };

      await this.producer.send({
        topic: this.env.KAFKA_TOPIC_ANALYTICS_EVENTS,
        key: messageKey,
        message: cacheHitEvent,
        ...(correlationId
          ? {
              headers: {
                [CORRELATION_ID_HEADER]: correlationId
              }
            }
          : {})
      });

      this.logger.info(
        {
          ...getActiveLogContext(),
          eventId: event.eventId,
          diffHash,
          cacheHit: true
        },
        'Published review completed from cache'
      );
      await this.onDiffContext(context);
      return;
    }

    const requestedAt = new Date().toISOString();

    const reviewRequestedEvent: ReviewRequestedEvent = {
      eventId: event.eventId,
      repositoryFullName: context.repositoryFullName,
      pullRequestNumber: context.pullRequestNumber,
      baseSha: context.baseSha,
      headSha: context.headSha,
      diffHash,
      diffContexts,
      requestedAt
    };

    await this.producer.send({
      topic: this.env.KAFKA_TOPIC_REVIEW_REQUESTED,
      key: messageKey,
      message: reviewRequestedEvent,
      ...(correlationId
        ? {
            headers: {
              [CORRELATION_ID_HEADER]: correlationId
            }
          }
        : {})
    });

    const analyticsEvent: AnalyticsPayload = {
      event_time: requestedAt,
      event_id: `${event.eventId}:review_requested`,
      repo_id: event.repository.id,
      repo_owner: event.repository.owner,
      repo_name: event.repository.name,
      pr_number: event.pullRequest.number,
      event_type: 'review_requested',
      operation: 'review_requested_published',
      kafka_topic: this.env.KAFKA_TOPIC_REVIEW_REQUESTED,
      diff_hash: diffHash,
      chunk_count: diffContexts.length
    };

    await this.producer.send({
      topic: this.env.KAFKA_TOPIC_ANALYTICS_EVENTS,
      key: messageKey,
      message: analyticsEvent,
      ...(correlationId
        ? {
            headers: {
              [CORRELATION_ID_HEADER]: correlationId
            }
          }
        : {})
    });

    this.logger.info(
      {
        ...getActiveLogContext(),
        eventId: event.eventId,
        diffHash,
        chunkCount: diffContexts.length
      },
      'Published review requested'
    );
    await this.onDiffContext(context);
  }
}

export const createDiffExtractorService = (options: DiffExtractorServiceOptions = {}): DiffExtractorService =>
  new DiffExtractorService(options);

export const startDiffExtractorMetrics = async () =>
  createStandaloneMetricsServer({
    serviceName: 'diff_extractor',
    port: loadDiffExtractorEnv().DIFF_EXTRACTOR_METRICS_PORT
  });

const isDirectExecution =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const logger = createServiceLogger('diff_extractor');
  const start = async () => {
    await initTracing({ serviceName: 'diff-extractor' });
    const metricsServer = await startDiffExtractorMetrics();
    const service = createDiffExtractorService();
    const shutdownController = createGracefulShutdownController({
      serviceName: 'diff-extractor',
      onShutdown: async () => {
        const results = await Promise.allSettled([
          service.stop(),
          metricsServer.close(),
          shutdownTracing()
        ]);
        for (const result of results) {
          if (result.status === 'rejected') {
            logger.error({ ...getActiveLogContext(), err: result.reason }, 'Shutdown step failed');
          }
        }
      }
    });
    shutdownController.bindSignals();

    try {
      await service.start();
    } catch (error) {
      await shutdownController.shutdown();
      throw error;
    }
  };

  start().catch((error: unknown) => {
    logger.error({ ...getActiveLogContext(), err: error }, 'Diff extractor failed');
    process.exitCode = 1;
  });
}

