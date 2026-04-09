import { CORRELATION_ID_HEADER, TypedConsumer, TypedProducer } from '@prismai/event-bus';
import { createServiceLogger, getActiveLogContext, getEnv, type ReviewResult } from '@prismai/shared';
import { Kafka } from 'kafkajs';

import { createGitHubAdapter } from './adapters/github.js';
import type { UpdateCheckStatusRequest, VCSAdapter, VCSCheckConclusion } from './vcs-adapter.js';

type AnalyticsPayloadValue = string | number | boolean | null;
type AnalyticsPayload = Record<string, AnalyticsPayloadValue>;
type ReviewCompletedTopicMap = Record<string, ReviewCompletedEvent>;
type AnalyticsProducerTopicMap = Record<string, AnalyticsPayload>;

interface ReviewCompletedEvent {
  eventId: string;
  repositoryFullName: string;
  pullRequestNumber: number;
  baseSha: string;
  headSha: string;
  diffHash: string;
  completedAt: string;
  cacheHit: boolean;
  reviewResult: ReviewResult;
  markdownSummary?: string;
}

interface PublishOutcome {
  inlinePosted: number;
  inlineFailed: number;
  inlineSkipped: number;
  summaryPosted: boolean;
  checkStatusUpdated: boolean;
  checkConclusion: VCSCheckConclusion;
  errors: Error[];
}

type InlineIssue = ReviewResult['issues'][number] & { line: number };

export interface VcsAdapterServiceOptions {
  consumer?: TypedConsumer<ReviewCompletedTopicMap>;
  producer?: TypedProducer<AnalyticsProducerTopicMap>;
  adapter?: VCSAdapter;
  checkName?: string;
}

const DEFAULT_CHECK_NAME = 'PRismAI Review';

const toError = (error: unknown, fallbackMessage: string): Error => {
  if (error instanceof Error) {
    return error;
  }

  return new Error(fallbackMessage);
};

const parseRepositoryFullName = (
  repositoryFullName: string
): { owner: string; name: string; ownerName: string } => {
  const [owner = '', ...nameParts] = repositoryFullName.split('/');
  const name = nameParts.join('/');
  return {
    owner,
    name,
    ownerName: repositoryFullName
  };
};

const toInlineCommentBody = (issue: ReviewResult['issues'][number]): string =>
  [
    `**${issue.severity.toUpperCase()}** ${issue.title}`,
    issue.message,
    issue.suggestion ? `Suggested fix:\n${issue.suggestion}` : undefined
  ]
    .filter((segment): segment is string => typeof segment === 'string')
    .join('\n\n');

const toCheckConclusion = (decision: ReviewResult['decision']): VCSCheckConclusion => {
  if (decision === 'approve') {
    return 'success';
  }

  if (decision === 'request_changes') {
    return 'failure';
  }

  return 'neutral';
};

const toRepoId = (messageKey: string | null): number => {
  if (!messageKey) {
    return 0;
  }

  const parsed = Number.parseInt(messageKey, 10);
  return Number.isFinite(parsed) ? parsed : 0;
};

const mapErrorMessage = (error: Error): string => error.message;

export class VcsAdapterService {
  private readonly env = getEnv();
  private readonly logger = createServiceLogger('vcs_adapter', this.env.LOG_LEVEL);
  private readonly consumer: TypedConsumer<ReviewCompletedTopicMap>;
  private readonly producer: TypedProducer<AnalyticsProducerTopicMap>;
  private readonly adapter: VCSAdapter;
  private readonly checkName: string;

  public constructor(options: VcsAdapterServiceOptions = {}) {
    const kafka = new Kafka({
      clientId: `${this.env.KAFKA_CLIENT_ID}-vcs-adapter`,
      brokers: this.env.KAFKA_BROKERS.split(',').map((broker) => broker.trim())
    });

    this.consumer =
      options.consumer ??
      new TypedConsumer<ReviewCompletedTopicMap>(
        kafka.consumer({ groupId: `${this.env.KAFKA_GROUP_ID}-vcs-adapter` })
      );
    this.producer =
      options.producer ?? new TypedProducer<AnalyticsProducerTopicMap>(kafka.producer());
    this.adapter = options.adapter ?? createGitHubAdapter();
    this.checkName = options.checkName ?? DEFAULT_CHECK_NAME;
  }

  public async start(): Promise<void> {
    await Promise.all([this.consumer.connect(), this.producer.connect()]);
    await this.consumer.subscribe(this.env.KAFKA_TOPIC_REVIEW_COMPLETED);

    await this.consumer.run({
      handlers: {
        [this.env.KAFKA_TOPIC_REVIEW_COMPLETED]: ({ message, key, correlationId }) =>
          this.handleReviewCompleted(message, key, correlationId)
      }
    });
  }

  public async stop(): Promise<void> {
    await Promise.all([this.consumer.disconnect(), this.producer.disconnect()]);
  }

  private async handleReviewCompleted(
    event: ReviewCompletedEvent,
    messageKey: string | null,
    correlationId: string | null = null
  ): Promise<void> {
    const repository = parseRepositoryFullName(event.repositoryFullName);
    const repoId = toRepoId(messageKey);
    const analyticsKey = messageKey ?? event.repositoryFullName;
    const outcome = await this.publishReview(event, repository);
    const analyticsEvents = this.buildAnalyticsEvents(event, outcome, repository, repoId);

    await Promise.all(
      analyticsEvents.map((analyticsEvent) =>
        this.producer.send({
          topic: this.env.KAFKA_TOPIC_ANALYTICS_EVENTS,
          key: analyticsKey,
          message: analyticsEvent,
          ...(correlationId
            ? {
                headers: {
                  [CORRELATION_ID_HEADER]: correlationId
                }
              }
            : {})
        })
      )
    );

    this.logger.info(
      {
        ...getActiveLogContext(),
        correlationId: correlationId ?? undefined,
        eventId: event.eventId,
        analyticsEvents: analyticsEvents.length
      },
      'Published VCS analytics events'
    );

    if (outcome.errors.length > 0) {
      throw new AggregateError(outcome.errors, 'Failed to publish one or more VCS side effects.');
    }
  }

  private async publishReview(
    event: ReviewCompletedEvent,
    repository: { owner: string; name: string }
  ): Promise<PublishOutcome> {
    const errors: Error[] = [];
    let inlinePosted = 0;
    let inlineFailed = 0;
    let inlineSkipped = 0;

    const inlineIssues = event.reviewResult.issues.filter(
      (issue): issue is InlineIssue => issue.line !== undefined
    );
    inlineSkipped = Math.max(0, event.reviewResult.issues.length - inlineIssues.length);

    const inlineResults = await Promise.allSettled(
      inlineIssues.map((issue) =>
        this.adapter.postInlineComment({
          provider: 'github',
          repository,
            changeRequest: { number: event.pullRequestNumber },
            body: toInlineCommentBody(issue),
            location: {
              path: issue.path,
              line: issue.line,
              side: 'right',
              commitSha: event.headSha
            }
        })
      )
    );

    for (const result of inlineResults) {
      if (result.status === 'fulfilled') {
        inlinePosted += 1;
      } else {
        inlineFailed += 1;
        errors.push(
          new Error(`Inline comment publish failed: ${toError(result.reason, 'Unknown error').message}`)
        );
      }
    }

    const summaryResult = await Promise.allSettled([
      this.adapter.postSummaryComment({
        provider: 'github',
        repository,
        changeRequest: { number: event.pullRequestNumber },
        body: event.markdownSummary ?? event.reviewResult.summary
      })
    ]);

    const summaryPosted = summaryResult[0]?.status === 'fulfilled';
    if (!summaryPosted && summaryResult[0]?.status === 'rejected') {
      errors.push(
        new Error(
          `Summary comment publish failed: ${toError(summaryResult[0].reason, 'Unknown error').message}`
        )
      );
    }

    const checkConclusion = toCheckConclusion(event.reviewResult.decision);
    const checkRequest: UpdateCheckStatusRequest = {
      provider: 'github',
      repository,
      changeRequest: { number: event.pullRequestNumber },
      headSha: event.headSha,
      checkName: this.checkName,
      status: 'completed',
      conclusion: checkConclusion,
      summary: event.reviewResult.summary,
      externalId: event.reviewResult.reviewId
    };

    const checkResult = await Promise.allSettled([this.adapter.updateCheckStatus(checkRequest)]);
    const checkStatusUpdated = checkResult[0]?.status === 'fulfilled';
    if (!checkStatusUpdated && checkResult[0]?.status === 'rejected') {
      errors.push(
        new Error(
          `Check status update failed: ${toError(checkResult[0].reason, 'Unknown error').message}`
        )
      );
    }

    return {
      inlinePosted,
      inlineFailed,
      inlineSkipped,
      summaryPosted,
      checkStatusUpdated,
      checkConclusion,
      errors
    };
  }

  private buildAnalyticsEvents(
    event: ReviewCompletedEvent,
    outcome: PublishOutcome,
    repository: { owner: string; name: string; ownerName: string },
    repoId: number
  ): AnalyticsPayload[] {
    const now = new Date().toISOString();
    const hasErrors = outcome.errors.length > 0;
    const errorMessages = outcome.errors.map(mapErrorMessage).join(' | ');

    const commentsEvent: AnalyticsPayload = {
      event_time: now,
      event_id: `${event.eventId}:vcs_comments`,
      repo_id: repoId,
      repo_owner: repository.owner,
      repo_name: repository.name,
      pr_number: event.pullRequestNumber,
      event_type: 'comment_posted',
      operation: 'vcs_comments_published',
      cache_hit: event.cacheHit,
      issue_count: event.reviewResult.issues.length,
      inline_posted: outcome.inlinePosted,
      inline_failed: outcome.inlineFailed,
      inline_skipped: outcome.inlineSkipped,
      summary_posted: outcome.summaryPosted,
      outcome: hasErrors ? 'failure' : 'success',
      ...(errorMessages.length > 0 ? { error: errorMessages } : {})
    };

    const completedAt = Date.parse(event.completedAt);
    const createdAt = Date.parse(event.reviewResult.createdAt);
    const latencyMs =
      Number.isNaN(completedAt) || Number.isNaN(createdAt) ? null : Math.max(0, completedAt - createdAt);

    const checkEvent: AnalyticsPayload = {
      event_time: now,
      event_id: `${event.eventId}:vcs_check`,
      repo_id: repoId,
      repo_owner: repository.owner,
      repo_name: repository.name,
      pr_number: event.pullRequestNumber,
      event_type: 'review_completed',
      operation: 'vcs_check_status_updated',
      cache_hit: event.cacheHit,
      issue_count: event.reviewResult.issues.length,
      latency_ms: latencyMs,
      check_status_updated: outcome.checkStatusUpdated,
      check_conclusion: outcome.checkConclusion,
      overall_outcome: hasErrors ? 'failure' : 'success',
      repository_full_name: repository.ownerName,
      ...(errorMessages.length > 0 ? { check_error: errorMessages } : {})
    };

    return [commentsEvent, checkEvent];
  }
}

export const createVcsAdapterService = (options: VcsAdapterServiceOptions = {}): VcsAdapterService =>
  new VcsAdapterService(options);
