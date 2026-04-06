import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const env = {
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    WEBHOOK_SERVICE_PORT: 3001,
    DIFF_EXTRACTOR_PORT: 3002,
    REVIEW_ORCHESTRATOR_PORT: 3003,
    ANALYTICS_API_PORT: 3004,
    DASHBOARD_PORT: 3000,
    KAFKA_BROKERS: 'localhost:9092',
    KAFKA_CLIENT_ID: 'client',
    KAFKA_GROUP_ID: 'group',
    KAFKA_TOPIC_PR_CREATED: 'pr.created',
    KAFKA_TOPIC_PR_UPDATED: 'pr.updated',
    KAFKA_TOPIC_REVIEW_REQUESTED: 'review.requested',
    KAFKA_TOPIC_REVIEW_COMPLETED: 'review.completed',
    KAFKA_TOPIC_ANALYTICS_EVENTS: 'analytics.events',
    REDIS_URL: 'redis://localhost:6379',
    CACHE_TTL_SECONDS: 60,
    DATABASE_URL: 'postgres://user:pass@localhost:5432/db',
    TIMESCALE_SSL: false,
    GITHUB_WEBHOOK_SECRET: 'secret',
    GITHUB_APP_ID: '1',
    GITHUB_APP_PRIVATE_KEY: 'key',
    GITHUB_INSTALLATION_ID: '1',
    LLM_PROVIDER: 'openai',
    OPENAI_MODEL: 'gpt-4o-mini',
    OLLAMA_MODEL: 'llama3.1',
    VLLM_MODEL: 'meta-llama/Llama-3.1-8B-Instruct',
    LLM_TIMEOUT_MS: 30000,
    LLM_MAX_RETRIES: 3,
    LLM_INITIAL_BACKOFF_MS: 300,
    LLM_MAX_BACKOFF_MS: 5000,
    MAX_TOKENS_PER_CHUNK: 4000,
    OTEL_SERVICE_NAME: 'prismai-test'
  };

  const state = {
    env,
    pgQuery: vi.fn(async () => undefined),
    pgRelease: vi.fn(() => undefined),
    pgConnect: vi.fn(async () => ({ query: state.pgQuery, release: state.pgRelease })),
    pgEnd: vi.fn(async () => undefined),
    consumerConnect: vi.fn(async () => undefined),
    consumerDisconnect: vi.fn(async () => undefined),
    consumerSubscribe: vi.fn(async () => undefined),
    consumerRun: vi.fn(
      async ({
        handlers
      }: {
        handlers: Record<
          string,
          (payload: { message: unknown; partition: number; offset: string }) => Promise<void> | void
        >;
      }) => {
        state.handlers = handlers;
      }
    ),
    handlers: {} as Record<
      string,
      (payload: { message: unknown; partition: number; offset: string }) => Promise<void> | void
    >,
    redisConnect: vi.fn(async () => undefined),
    redisDisconnect: vi.fn(async () => undefined),
    redisMultiExecResults: [] as unknown[],
    redisMultiCalls: [] as Array<{
      incr: ReturnType<typeof vi.fn>;
      pfAdd: ReturnType<typeof vi.fn>;
      zAdd: ReturnType<typeof vi.fn>;
      exec: ReturnType<typeof vi.fn>;
    }>
  };

  return state;
});

vi.mock('@prismai/shared', () => ({
  getEnv: () => mocks.env,
  createServiceLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }),
  getActiveLogContext: () => ({})
}));

vi.mock('pg', () => ({
  Pool: vi.fn().mockImplementation(() => ({
    connect: mocks.pgConnect,
    end: mocks.pgEnd
  }))
}));

vi.mock('redis', () => ({
  createClient: vi.fn().mockImplementation(() => ({
    connect: mocks.redisConnect,
    disconnect: mocks.redisDisconnect,
    multi: () => {
      const pipeline = {
        incr: vi.fn().mockReturnThis(),
        pfAdd: vi.fn().mockReturnThis(),
        zAdd: vi.fn().mockReturnThis(),
        exec: vi.fn(async () => mocks.redisMultiExecResults)
      };
      mocks.redisMultiCalls.push(pipeline);
      return pipeline;
    }
  }))
}));

vi.mock('kafkajs', () => ({
  Kafka: vi.fn().mockImplementation(() => ({
    consumer: vi.fn(() => ({}))
  }))
}));

vi.mock('@prismai/event-bus', () => ({
  TypedConsumer: class {
    public connect = mocks.consumerConnect;
    public disconnect = mocks.consumerDisconnect;
    public subscribe = mocks.consumerSubscribe;
    public run = mocks.consumerRun;
  }
}));

import { createAnalyticsConsumerService } from './index.js';

describe('AnalyticsConsumerService', () => {
  beforeEach(() => {
    mocks.pgQuery.mockClear();
    mocks.pgRelease.mockClear();
    mocks.pgConnect.mockClear();
    mocks.pgEnd.mockClear();
    mocks.consumerConnect.mockClear();
    mocks.consumerDisconnect.mockClear();
    mocks.consumerSubscribe.mockClear();
    mocks.consumerRun.mockClear();
    mocks.redisConnect.mockClear();
    mocks.redisDisconnect.mockClear();
    mocks.redisMultiCalls = [];
    mocks.redisMultiExecResults = [1, 1, 9, 1];
    mocks.handlers = {};
  });

  it('flushes valid events to postgres and redis metrics', async () => {
    const service = createAnalyticsConsumerService({ batchSize: 1, flushIntervalMs: 60_000 });
    await service.start();

    const handler = mocks.handlers[mocks.env.KAFKA_TOPIC_ANALYTICS_EVENTS];
    expect(handler).toBeTypeOf('function');

    await handler?.({
      message: {
        event_time: '2025-01-01T00:00:00.000Z',
        event_id: 'evt-1',
        repo_id: 42,
        repo_owner: 'octo',
        repo_name: 'repo',
        pr_number: 77,
        event_type: 'review_completed',
        latency_ms: 321,
        issue_count: 2,
        cache_hit: true
      },
      partition: 2,
      offset: '15'
    });

    expect(mocks.pgQuery).toHaveBeenCalledTimes(1);
    const [insertSql, values] = mocks.pgQuery.mock.calls[0] as unknown as [string, unknown[]];
    expect(insertSql).toContain('INSERT INTO review_events');
    expect(insertSql).toContain('ON CONFLICT (event_time, event_id) DO NOTHING');
    expect(values).toHaveLength(11);
    expect(values[1]).toBe('evt-1');
    expect(values[2]).toBe(42);
    expect(values[6]).toBe('review_completed');

    expect(mocks.redisMultiCalls).toHaveLength(2);
    const firstPipeline = mocks.redisMultiCalls[0]!;
    expect(firstPipeline.incr).toHaveBeenCalledWith('analytics:events:total');
    expect(firstPipeline.pfAdd).toHaveBeenCalledWith('analytics:prs:unique', '42#77');
    const secondPipeline = mocks.redisMultiCalls[1]!;
    expect(secondPipeline.zAdd).toHaveBeenCalledWith('analytics:repos:top', [
      { score: 9, value: 'octo/repo' }
    ]);

    await service.stop();
  });

  it('ignores invalid events', async () => {
    const service = createAnalyticsConsumerService({ batchSize: 1, flushIntervalMs: 60_000 });
    await service.start();

    const handler = mocks.handlers[mocks.env.KAFKA_TOPIC_ANALYTICS_EVENTS];
    await handler?.({
      message: {
        repo_id: 42,
        repo_owner: 'octo',
        repo_name: 'repo',
        event_type: 'unsupported_type'
      },
      partition: 0,
      offset: '1'
    });

    expect(mocks.pgQuery).not.toHaveBeenCalled();
    expect(mocks.redisMultiCalls).toHaveLength(0);
    await service.stop();
  });

  it('flushes pending rows on stop and closes dependencies', async () => {
    const service = createAnalyticsConsumerService({ batchSize: 10, flushIntervalMs: 60_000 });
    await service.start();

    const handler = mocks.handlers[mocks.env.KAFKA_TOPIC_ANALYTICS_EVENTS];
    await handler?.({
      message: {
        event_time: '2025-01-01T00:00:00.000Z',
        event_id: 'evt-2',
        repo_id: 10,
        repo_owner: 'acme',
        repo_name: 'api',
        event_type: 'pr_created'
      },
      partition: 1,
      offset: '99'
    });

    expect(mocks.pgQuery).not.toHaveBeenCalled();
    await service.stop();

    expect(mocks.pgQuery).toHaveBeenCalledTimes(1);
    expect(mocks.consumerDisconnect).toHaveBeenCalledTimes(1);
    expect(mocks.redisDisconnect).toHaveBeenCalledTimes(1);
    expect(mocks.pgEnd).toHaveBeenCalledTimes(1);
  });
});
