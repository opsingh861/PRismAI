import { TypedConsumer } from '@prismai/event-bus';
import {
  createGracefulShutdownController,
  createServiceLogger,
  createStandaloneMetricsServer,
  getActiveLogContext,
  getEnv,
  initTracing,
  shutdownTracing,
  type Env
} from '@prismai/shared';
import { Kafka } from 'kafkajs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { createClient, type RedisClientType } from 'redis';

const ALLOWED_EVENT_TYPES = new Set([
  'pr_created',
  'pr_updated',
  'review_requested',
  'review_completed',
  'cache_hit',
  'cache_miss',
  'comment_posted'
] as const);

type AllowedEventType = (typeof ALLOWED_EVENT_TYPES extends Set<infer T> ? T : never) & string;

type AnalyticsEventPayload = Record<string, unknown>;

interface ReviewEventRow {
  eventTime: Date;
  eventId: string;
  repoId: number;
  repoOwner: string;
  repoName: string;
  prNumber: number | null;
  eventType: AllowedEventType;
  latencyMs: number | null;
  issueCount: number | null;
  cacheHit: boolean | null;
  payload: AnalyticsEventPayload;
}

interface RepoMetric {
  member: string;
}

export interface AnalyticsConsumerOptions {
  batchSize?: number;
  flushIntervalMs?: number;
}

export const loadAnalyticsConsumerEnv = () => getEnv();
export { runMigrations } from './migrations/run-migrations.js';

const DEFAULT_BATCH_SIZE = 200;
const DEFAULT_FLUSH_INTERVAL_MS = 2000;

const toRecord = (value: unknown): Record<string, unknown> | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
};

const coerceNumber = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const coerceInteger = (value: unknown): number | null => {
  const numeric = coerceNumber(value);
  return numeric !== null ? Math.trunc(numeric) : null;
};

const coerceBoolean = (value: unknown): boolean | null => {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    if (value.toLowerCase() === 'true') {
      return true;
    }
    if (value.toLowerCase() === 'false') {
      return false;
    }
  }
  return null;
};

const coerceDate = (value: unknown): Date | null => {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
};

const getString = (...values: unknown[]): string | null => {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
};

const getNested = (record: Record<string, unknown>, ...path: string[]): unknown => {
  let cursor: unknown = record;
  for (const segment of path) {
    const typed = toRecord(cursor);
    if (!typed || !(segment in typed)) {
      return undefined;
    }
    cursor = typed[segment];
  }
  return cursor;
};

const parseEvent = (value: unknown, fallbackEventId: string): ReviewEventRow | null => {
  const payload = toRecord(value);
  if (!payload) {
    return null;
  }

  const repoId = coerceInteger(
    payload.repo_id ?? payload.repoId ?? getNested(payload, 'repository', 'id')
  );
  const repoOwner = getString(
    payload.repo_owner,
    payload.repoOwner,
    getNested(payload, 'repository', 'owner'),
    getNested(payload, 'repository', 'owner', 'login')
  );
  const repoName = getString(
    payload.repo_name,
    payload.repoName,
    getNested(payload, 'repository', 'name')
  );
  const rawEventType = getString(payload.event_type, payload.eventType, payload.type);
  const eventTime =
    coerceDate(payload.event_time ?? payload.eventTime ?? payload.timestamp) ?? new Date();
  const eventId = getString(payload.event_id, payload.eventId, payload.id) ?? fallbackEventId;

  if (repoId === null || repoOwner === null || repoName === null || rawEventType === null) {
    return null;
  }

  if (!ALLOWED_EVENT_TYPES.has(rawEventType as AllowedEventType)) {
    return null;
  }

  const prNumber = coerceInteger(
    payload.pr_number ??
      payload.prNumber ??
      payload.pull_request_number ??
      payload.pullRequestNumber ??
      getNested(payload, 'pull_request', 'number')
  );

  return {
    eventTime,
    eventId,
    repoId,
    repoOwner,
    repoName,
    prNumber,
    eventType: rawEventType as AllowedEventType,
    latencyMs: coerceNumber(payload.latency_ms ?? payload.latencyMs),
    issueCount: coerceInteger(payload.issue_count ?? payload.issueCount),
    cacheHit: coerceBoolean(payload.cache_hit ?? payload.cacheHit),
    payload
  };
};

const createInsertQuery = (rows: ReviewEventRow[]): { text: string; values: unknown[] } => {
  const values: unknown[] = [];
  const placeholderGroups = rows.map((row, index) => {
    const offset = index * 11;
    values.push(
      row.eventTime,
      row.eventId,
      row.repoId,
      row.repoOwner,
      row.repoName,
      row.prNumber,
      row.eventType,
      row.latencyMs,
      row.issueCount,
      row.cacheHit,
      JSON.stringify(row.payload)
    );

    return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7}, $${offset + 8}, $${offset + 9}, $${offset + 10}, $${offset + 11}::jsonb)`;
  });

  return {
    text: `
      INSERT INTO review_events (
        event_time,
        event_id,
        repo_id,
        repo_owner,
        repo_name,
        pr_number,
        event_type,
        latency_ms,
        issue_count,
        cache_hit,
        payload
      ) VALUES ${placeholderGroups.join(', ')}
      ON CONFLICT (event_time, event_id) DO NOTHING
    `,
    values
  };
};

export class AnalyticsConsumerService {
  private readonly env: Env;
  private readonly logger: ReturnType<typeof createServiceLogger>;
  private readonly batchSize: number;
  private readonly flushIntervalMs: number;
  private readonly pgPool: Pool;
  private readonly redis: RedisClientType;
  private readonly consumer: TypedConsumer<Record<string, AnalyticsEventPayload>>;
  private readonly metricsPrefix = 'analytics';
  private readonly batch: ReviewEventRow[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private flushPromise: Promise<void> | null = null;
  private stopping = false;

  public constructor(options?: AnalyticsConsumerOptions) {
    this.env = getEnv();
    this.logger = createServiceLogger('analytics_consumer', this.env.LOG_LEVEL);
    this.batchSize = options?.batchSize ?? DEFAULT_BATCH_SIZE;
    this.flushIntervalMs = options?.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;

    this.pgPool = new Pool({
      connectionString: this.env.DATABASE_URL,
      ssl: this.env.TIMESCALE_SSL ? { rejectUnauthorized: false } : undefined
    });

    this.redis = createClient({ url: this.env.REDIS_URL });

    const kafka = new Kafka({
      clientId: `${this.env.KAFKA_CLIENT_ID}-analytics-consumer`,
      brokers: this.env.KAFKA_BROKERS.split(',').map((broker) => broker.trim())
    });

    this.consumer = new TypedConsumer(
      kafka.consumer({ groupId: `${this.env.KAFKA_GROUP_ID}-analytics-consumer` })
    );
  }

  public async start(): Promise<void> {
    await this.redis.connect();
    await this.consumer.connect();
    await this.consumer.subscribe(this.env.KAFKA_TOPIC_ANALYTICS_EVENTS);

    this.flushTimer = setInterval(() => {
      void this.flushBatch().catch((error: unknown) => {
        this.logger.error({ ...getActiveLogContext(), err: error }, 'Batch flush failed');
      });
    }, this.flushIntervalMs);

    this.logger.info(
      { ...getActiveLogContext(), topic: this.env.KAFKA_TOPIC_ANALYTICS_EVENTS },
      'Analytics consumer started'
    );
    await this.consumer.run({
      handlers: {
        [this.env.KAFKA_TOPIC_ANALYTICS_EVENTS]: ({
          message,
          partition,
          offset,
          correlationId
        }) => {
          if (this.stopping) {
            return;
          }

          const parsed = parseEvent(message, `${partition}:${offset}`);
          if (!parsed) {
            this.logger.warn(
              {
                ...getActiveLogContext(),
                correlationId: correlationId ?? undefined,
                partition,
                offset
              },
              'Dropping invalid analytics event payload'
            );
            return;
          }

          this.batch.push(parsed);
          if (this.batch.length >= this.batchSize) {
            return this.flushBatch();
          }
        }
      }
    });
  }

  public async stop(): Promise<void> {
    this.stopping = true;

    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }

    await this.flushBatch();
    await this.consumer.disconnect();
    await this.redis.disconnect();
    await this.pgPool.end();
    this.logger.info({ ...getActiveLogContext() }, 'Analytics consumer stopped');
  }

  private async flushBatch(): Promise<void> {
    if (this.batch.length === 0) {
      return;
    }

    if (this.flushPromise) {
      return this.flushPromise;
    }

    this.flushPromise = this.flushBatchInternal().finally(() => {
      this.flushPromise = null;
    });

    return this.flushPromise;
  }

  private async flushBatchInternal(): Promise<void> {
    const rows = this.batch.splice(0, this.batch.length);
    if (rows.length === 0) {
      return;
    }

    const client = await this.pgPool.connect();
    try {
      const query = createInsertQuery(rows);
      await client.query(query.text, query.values);
    } finally {
      client.release();
    }

    await this.updateRedisMetrics(rows);
  }

  private async updateRedisMetrics(rows: ReviewEventRow[]): Promise<void> {
    const pipeline = this.redis.multi();
    const repoMetrics = new Map<string, RepoMetric>();
    const lastRepoIncrementResultByKey = new Map<string, number>();
    const uniquePrMembers = new Set<string>();
    let resultIndex = 0;

    for (const row of rows) {
      pipeline.incr(`${this.metricsPrefix}:events:total`);
      resultIndex += 1;

      pipeline.incr(`${this.metricsPrefix}:events:type:${row.eventType}`);
      resultIndex += 1;

      const repoCounterKey = `${this.metricsPrefix}:repo:${row.repoId}:volume`;
      const repoMember = `${row.repoOwner}/${row.repoName}`;
      repoMetrics.set(repoCounterKey, { member: repoMember });
      pipeline.incr(repoCounterKey);
      lastRepoIncrementResultByKey.set(repoCounterKey, resultIndex);
      resultIndex += 1;

      if (row.prNumber !== null) {
        uniquePrMembers.add(`${row.repoId}#${row.prNumber}`);
      }
    }

    for (const prMember of uniquePrMembers) {
      pipeline.pfAdd(`${this.metricsPrefix}:prs:unique`, prMember);
    }

    const incrementResults = await pipeline.exec();
    const topReposPipeline = this.redis.multi();

    for (const [repoCounterKey, repoMetric] of repoMetrics.entries()) {
      const resultIndex = lastRepoIncrementResultByKey.get(repoCounterKey);
      if (resultIndex === undefined) {
        continue;
      }

      const scoreCandidate = incrementResults[resultIndex];
      const score =
        typeof scoreCandidate === 'number'
          ? scoreCandidate
          : Number.parseInt(String(scoreCandidate), 10);

      if (Number.isFinite(score)) {
        topReposPipeline.zAdd(`${this.metricsPrefix}:repos:top`, [
          { score, value: repoMetric.member }
        ]);
      }
    }

    await topReposPipeline.exec();
  }
}

export const createAnalyticsConsumerService = (
  options?: AnalyticsConsumerOptions
): AnalyticsConsumerService => new AnalyticsConsumerService(options);

const isDirectExecution =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const logger = createServiceLogger('analytics_consumer');
  const start = async () => {
    await initTracing({ serviceName: 'analytics-consumer' });
    const env = loadAnalyticsConsumerEnv();
    const metricsServer = await createStandaloneMetricsServer({
      serviceName: 'analytics_consumer',
      port: env.ANALYTICS_CONSUMER_METRICS_PORT
    });
    const service = createAnalyticsConsumerService();
    const shutdownController = createGracefulShutdownController({
      serviceName: 'analytics-consumer',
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
    logger.error({ ...getActiveLogContext(), err: error }, 'Analytics consumer failed');
    process.exitCode = 1;
  });
}

