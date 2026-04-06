import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
    CACHE_TTL_SECONDS: 30,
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
    pgQuery: vi.fn(async () => ({ rows: [] as Array<Record<string, unknown>> })),
    pgEnd: vi.fn(async () => undefined),
    redisConnectShouldFail: false,
    redisStore: new Map<string, string>(),
    redisGet: vi.fn(async (key: string) => state.redisStore.get(key) ?? null),
    redisSet: vi.fn(async (key: string, value: string) => {
      state.redisStore.set(key, value);
      return 'OK';
    }),
    redisQuit: vi.fn(async () => 'OK'),
    redisConnect: vi.fn(async () => {
      if (state.redisConnectShouldFail) {
        throw new Error('redis down');
      }
    }),
    redisOn: vi.fn(() => undefined)
  };

  return state;
});

vi.mock('@prismai/shared', () => ({
  getEnv: () => mocks.env,
  createServiceMetrics: () => ({
    getMetricsPayload: vi.fn(async () => ({ contentType: 'text/plain', body: '' }))
  }),
  createLoggerOptions: () => ({ level: mocks.env.LOG_LEVEL }),
  createServiceLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }),
  getActiveLogContext: () => ({})
}));

vi.mock('pg', () => ({
  Pool: vi.fn().mockImplementation(() => ({
    query: mocks.pgQuery,
    end: mocks.pgEnd
  }))
}));

vi.mock('redis', () => ({
  createClient: vi.fn().mockImplementation(() => ({
    connect: mocks.redisConnect,
    on: mocks.redisOn,
    get: mocks.redisGet,
    set: mocks.redisSet,
    quit: mocks.redisQuit
  }))
}));

import { createAnalyticsApi } from './index.js';

describe('createAnalyticsApi routes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-02T00:00:00.000Z'));
    mocks.redisConnectShouldFail = false;
    mocks.redisStore.clear();
    mocks.pgQuery.mockReset();
    mocks.pgEnd.mockClear();
    mocks.redisConnect.mockClear();
    mocks.redisOn.mockClear();
    mocks.redisGet.mockClear();
    mocks.redisSet.mockClear();
    mocks.redisQuit.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns summary payload and serves subsequent requests from cache', async () => {
    mocks.pgQuery.mockResolvedValueOnce({
      rows: [
        {
          total_events: '12',
          reviews_completed: '4',
          issues_found: '7',
          avg_latency_ms: 150,
          max_latency_ms: 320,
          cache_hits: '9',
          cache_misses: '3'
        }
      ]
    });

    const app = await createAnalyticsApi();

    const first = await app.inject({ method: 'GET', url: '/api/analytics/summary' });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json();
    expect(firstBody.data).toMatchObject({
      totalEvents: 12,
      reviewsCompleted: 4,
      issuesFound: 7,
      avgLatencyMs: 150,
      maxLatencyMs: 320,
      cacheHitRate: 0.75
    });
    expect(mocks.pgQuery).toHaveBeenCalledTimes(1);
    expect(mocks.redisSet).toHaveBeenCalledTimes(1);

    const second = await app.inject({ method: 'GET', url: '/api/analytics/summary' });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(firstBody);
    expect(mocks.pgQuery).toHaveBeenCalledTimes(1);
    expect(mocks.redisGet).toHaveBeenCalledTimes(2);

    await app.close();
    expect(mocks.pgEnd).toHaveBeenCalledTimes(1);
    expect(mocks.redisQuit).toHaveBeenCalledTimes(1);
  });

  it('returns 400 for invalid query params', async () => {
    const app = await createAnalyticsApi();

    const invalidBucket = await app.inject({
      method: 'GET',
      url: '/api/analytics/volume?bucket=week'
    });
    expect(invalidBucket.statusCode).toBe(400);
    expect(invalidBucket.json()).toEqual({
      error: "Invalid bucket: expected 'hour' or 'day'."
    });

    const invalidRepoId = await app.inject({
      method: 'GET',
      url: '/api/analytics/latency?repoId=abc'
    });
    expect(invalidRepoId.statusCode).toBe(400);
    expect(invalidRepoId.json()).toEqual({
      error: 'Invalid repoId: expected a positive integer.'
    });

    const invalidMetric = await app.inject({
      method: 'GET',
      url: '/api/analytics/repos/top?metric=bad'
    });
    expect(invalidMetric.statusCode).toBe(400);
    expect(invalidMetric.json()).toEqual({
      error: "Invalid metric: expected one of 'volume', 'issues', 'latency'."
    });

    expect(mocks.pgQuery).not.toHaveBeenCalled();
    await app.close();
  });

  it('continues serving responses when redis is unavailable', async () => {
    mocks.redisConnectShouldFail = true;
    mocks.pgQuery.mockResolvedValueOnce({
      rows: [
        {
          total_events: '1',
          reviews_completed: '0',
          issues_found: '0',
          avg_latency_ms: null,
          max_latency_ms: null,
          cache_hits: '0',
          cache_misses: '0'
        }
      ]
    });

    const app = await createAnalyticsApi();
    const response = await app.inject({ method: 'GET', url: '/api/analytics/summary' });

    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({
      totalEvents: 1,
      reviewsCompleted: 0,
      issuesFound: 0,
      avgLatencyMs: null,
      maxLatencyMs: null,
      cacheHitRate: null
    });
    expect(mocks.pgQuery).toHaveBeenCalledTimes(1);
    expect(mocks.redisGet).not.toHaveBeenCalled();
    expect(mocks.redisSet).not.toHaveBeenCalled();

    await app.close();
    expect(mocks.redisQuit).not.toHaveBeenCalled();
  });
});
