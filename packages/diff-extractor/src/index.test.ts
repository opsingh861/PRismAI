import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TypedConsumer, TypedProducer } from '@prismai/event-bus';
import type { DiffContext, ReviewCache, ReviewCompletedCacheEnvelope, WebhookEvent } from '@prismai/shared';

import { createDiffExtractorService } from './index.js';

const envFixture: Record<string, string> = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  WEBHOOK_SERVICE_PORT: '3001',
  WEBHOOK_SERVICE_METRICS_PORT: '9101',
  DIFF_EXTRACTOR_PORT: '3002',
  DIFF_EXTRACTOR_METRICS_PORT: '9102',
  REVIEW_ORCHESTRATOR_PORT: '3003',
  REVIEW_ORCHESTRATOR_METRICS_PORT: '9103',
  ANALYTICS_API_PORT: '3004',
  ANALYTICS_CONSUMER_METRICS_PORT: '9104',
  DASHBOARD_PORT: '3000',
  DASHBOARD_METRICS_PORT: '9105',
  VCS_ADAPTER_METRICS_PORT: '9106',
  KAFKA_BROKERS: 'localhost:9092',
  KAFKA_CLIENT_ID: 'client',
  KAFKA_GROUP_ID: 'group',
  KAFKA_TOPIC_PR_CREATED: 'pr.created',
  KAFKA_TOPIC_PR_UPDATED: 'pr.updated',
  KAFKA_TOPIC_REVIEW_REQUESTED: 'review.requested',
  KAFKA_TOPIC_REVIEW_COMPLETED: 'review.completed',
  KAFKA_TOPIC_ANALYTICS_EVENTS: 'analytics.events',
  REDIS_URL: 'redis://localhost:6379',
  CACHE_TTL_SECONDS: '30',
  DATABASE_URL: 'postgres://user:pass@localhost:5432/db',
  TIMESCALE_SSL: 'false',
  GITHUB_WEBHOOK_SECRET: 'secret',
  GITHUB_APP_ID: '1',
  GITHUB_APP_PRIVATE_KEY: 'key',
  GITHUB_INSTALLATION_ID: '1',
  LLM_PROVIDER: 'openai',
  OPENAI_MODEL: 'gpt-4o-mini',
  OLLAMA_MODEL: 'llama3.1',
  VLLM_MODEL: 'meta-llama/Llama-3.1-8B-Instruct',
  LLM_TIMEOUT_MS: '30000',
  LLM_MAX_RETRIES: '3',
  LLM_INITIAL_BACKOFF_MS: '300',
  LLM_MAX_BACKOFF_MS: '5000',
  MAX_TOKENS_PER_CHUNK: '4000',
  OTEL_SERVICE_NAME: 'prismai-test'
};

const baseEnv = process.env;

const buildPullRequestEvent = (): Extract<WebhookEvent, { eventType: 'pull_request' }> => ({
  eventId: 'evt-1',
  provider: 'github',
  eventType: 'pull_request',
  action: 'opened',
  deliveryId: 'delivery-1',
  receivedAt: '2024-10-01T00:00:00.000Z',
  repository: {
    id: 99,
    owner: 'octo',
    name: 'repo',
    fullName: 'octo/repo',
    defaultBranch: 'main'
  },
  pullRequest: {
    id: 101,
    number: 42,
    title: 'Improve parser',
    draft: false,
    state: 'open',
    author: 'octocat',
    url: 'https://example.test/pr/42',
    base: { sha: 'base-sha', ref: 'main' },
    head: { sha: 'head-sha', ref: 'feature/parser' }
  }
});

const buildLargeDiff = (): string =>
  [
    'diff --git a/src/huge.ts b/src/huge.ts',
    '--- a/src/huge.ts',
    '+++ b/src/huge.ts',
    '@@ -1,1 +1,120 @@',
    '-const value = 1;',
    ...Array.from({ length: 120 }, (_, index) => `+const value_${index + 1} = "${'token-heavy-value '.repeat(6)}";`)
  ].join('\n');

describe('DiffExtractorService', () => {
  beforeEach(() => {
    process.env = { ...baseEnv, ...envFixture };
  });

  afterEach(() => {
    vi.useRealTimers();
    process.env = baseEnv;
  });

  it('consumes pr.created/pr.updated and emits parsed diff contexts', async () => {
    vi.useFakeTimers();
    const now = new Date('2024-12-01T12:34:56.000Z');
    vi.setSystemTime(now);
    const connect = vi.fn(async () => undefined);
    const subscribe = vi.fn(async () => undefined);
    const disconnect = vi.fn(async () => undefined);
    const producerConnect = vi.fn(async () => undefined);
    const producerDisconnect = vi.fn(async () => undefined);
    const send = vi.fn(async () => undefined);
    let handlers: Record<string, (payload: { message: WebhookEvent }) => Promise<void> | void> = {};
    const run = vi.fn(
      async (options: {
        handlers: Record<string, (payload: { message: WebhookEvent }) => Promise<void> | void>;
      }) => {
        handlers = options.handlers;
      }
    );

    const consumer = { connect, subscribe, disconnect, run } as unknown as TypedConsumer<
      Record<string, WebhookEvent>
    >;
    const producer = {
      connect: producerConnect,
      disconnect: producerDisconnect,
      send
    } as unknown as TypedProducer<Record<string, unknown>>;
    const fetch = vi.fn(async () =>
      [
        'diff --git a/src/service.ts b/src/service.ts',
        '--- a/src/service.ts',
        '+++ b/src/service.ts',
        '@@ -1,1 +1,2 @@',
        '-const v = 1;',
        '+const v = 2;',
        '+const z = 3;'
      ].join('\n')
    );
    const onDiffContext = vi.fn(async (_context: DiffContext) => undefined);
    const reviewCache: ReviewCache = {
      get: vi.fn(async () => null),
      set: vi.fn(async () => undefined),
      invalidate: vi.fn(async () => undefined)
    };

    const service = createDiffExtractorService({
      consumer,
      producer,
      diffFetcher: { fetch },
      onDiffContext,
      reviewCache
    });

    await service.start();

    expect(connect).toHaveBeenCalledTimes(1);
    expect(producerConnect).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(subscribe).toHaveBeenCalledWith('pr.created');
    expect(subscribe).toHaveBeenCalledWith('pr.updated');
    expect(run).toHaveBeenCalledTimes(1);

    const event = buildPullRequestEvent();
    await handlers['pr.created']?.({ message: event });
    await handlers['pr.updated']?.({ message: event });

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(reviewCache.get).toHaveBeenCalledTimes(2);
    expect(onDiffContext).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(4);
    expect(onDiffContext.mock.calls[0]?.[0]).toMatchObject({
      eventId: 'evt-1',
      repositoryFullName: 'octo/repo',
      pullRequestNumber: 42,
      files: [
        {
          path: 'src/service.ts',
          changeType: 'modified',
          additions: 2,
          deletions: 1
        }
      ]
    });
    const firstReviewRequested = send.mock.calls[0]?.[0];
    const firstAnalyticsEvent = send.mock.calls[1]?.[0];
    const secondReviewRequested = send.mock.calls[2]?.[0];
    if (!firstReviewRequested || !firstAnalyticsEvent || !secondReviewRequested) {
      throw new Error('Expected review.requested and analytics.events publishes.');
    }

    expect(firstReviewRequested).toMatchObject({
      topic: 'review.requested',
      key: '99'
    });
    expect(firstReviewRequested.message.requestedAt).toBe(now.toISOString());
    expect(firstReviewRequested.message.diffContexts).toHaveLength(1);
    expect(firstReviewRequested.message.diffHash).toMatch(/^[a-f0-9]{64}$/);
    expect(secondReviewRequested.message.diffHash).toBe(firstReviewRequested.message.diffHash);
    expect(firstAnalyticsEvent).toMatchObject({
      topic: 'analytics.events',
      key: '99',
      message: {
        event_type: 'review_requested',
        operation: 'review_requested_published',
        chunk_count: 1,
        event_time: now.toISOString()
      }
    });

    await service.stop();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(producerDisconnect).toHaveBeenCalledTimes(1);
  });

  it('integrates consume -> parse/chunk -> review.requested publication for large diffs', async () => {
    process.env.MAX_TOKENS_PER_CHUNK = '180';
    const connect = vi.fn(async () => undefined);
    const subscribe = vi.fn(async () => undefined);
    const disconnect = vi.fn(async () => undefined);
    const producerConnect = vi.fn(async () => undefined);
    const producerDisconnect = vi.fn(async () => undefined);
    const send = vi.fn(async () => undefined);
    let handlers: Record<string, (payload: { message: WebhookEvent }) => Promise<void> | void> = {};
    const run = vi.fn(
      async (options: {
        handlers: Record<string, (payload: { message: WebhookEvent }) => Promise<void> | void>;
      }) => {
        handlers = options.handlers;
      }
    );
    const consumer = { connect, subscribe, disconnect, run } as unknown as TypedConsumer<
      Record<string, WebhookEvent>
    >;
    const producer = {
      connect: producerConnect,
      disconnect: producerDisconnect,
      send
    } as unknown as TypedProducer<Record<string, unknown>>;
    const fetch = vi.fn(async () => buildLargeDiff());
    const reviewCache: ReviewCache = {
      get: vi.fn(async () => null),
      set: vi.fn(async () => undefined),
      invalidate: vi.fn(async () => undefined)
    };

    const service = createDiffExtractorService({
      consumer,
      producer,
      diffFetcher: { fetch },
      reviewCache
    });
    await service.start();

    await handlers['pr.created']?.({ message: buildPullRequestEvent() });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);

    const reviewRequested = send.mock.calls[0]?.[0];
    const analyticsEvent = send.mock.calls[1]?.[0];
    if (!reviewRequested || !analyticsEvent) {
      throw new Error('Expected review.requested and analytics.events publishes.');
    }

    expect(reviewRequested.topic).toBe('review.requested');
    expect(reviewRequested.message.diffContexts.length).toBeGreaterThan(1);
    expect(
      reviewRequested.message.diffContexts.every((chunk: DiffContext) => chunk.files[0]?.path === 'src/huge.ts')
    ).toBe(true);
    expect(analyticsEvent).toMatchObject({
      topic: 'analytics.events',
      message: {
        operation: 'review_requested_published',
        chunk_count: reviewRequested.message.diffContexts.length
      }
    });

    await service.stop();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(producerDisconnect).toHaveBeenCalledTimes(1);
  });

  it('short-circuits to review.completed with cache-hit analytics when cached payload exists', async () => {
    vi.useFakeTimers();
    const now = new Date('2024-12-01T12:35:56.000Z');
    vi.setSystemTime(now);
    const connect = vi.fn(async () => undefined);
    const subscribe = vi.fn(async () => undefined);
    const disconnect = vi.fn(async () => undefined);
    const producerConnect = vi.fn(async () => undefined);
    const producerDisconnect = vi.fn(async () => undefined);
    const send = vi.fn(async () => undefined);
    let handlers: Record<string, (payload: { message: WebhookEvent }) => Promise<void> | void> = {};
    const run = vi.fn(
      async (options: {
        handlers: Record<string, (payload: { message: WebhookEvent }) => Promise<void> | void>;
      }) => {
        handlers = options.handlers;
      }
    );
    const consumer = { connect, subscribe, disconnect, run } as unknown as TypedConsumer<
      Record<string, WebhookEvent>
    >;
    const producer = {
      connect: producerConnect,
      disconnect: producerDisconnect,
      send
    } as unknown as TypedProducer<Record<string, unknown>>;
    const fetch = vi.fn(async () =>
      [
        'diff --git a/src/service.ts b/src/service.ts',
        '--- a/src/service.ts',
        '+++ b/src/service.ts',
        '@@ -1,1 +1,2 @@',
        '-const v = 1;',
        '+const v = 2;',
        '+const z = 3;'
      ].join('\n')
    );
    const cachedPayload: ReviewCompletedCacheEnvelope = {
      reviewResult: {
        reviewId: 'rev-1',
        eventId: 'evt-1',
        repositoryFullName: 'octo/repo',
        pullRequestNumber: 42,
        decision: 'comment',
        summary: 'Cached summary',
        issues: [],
        model: 'test-model',
        latencyMs: 10,
        createdAt: '2024-10-01T00:00:00.000Z'
      },
      markdownSummary: 'Cached markdown summary'
    };
    const reviewCache: ReviewCache = {
      get: vi.fn(async () => cachedPayload),
      set: vi.fn(async () => undefined),
      invalidate: vi.fn(async () => undefined)
    };

    const service = createDiffExtractorService({
      consumer,
      producer,
      diffFetcher: { fetch },
      reviewCache
    });
    await service.start();

    await handlers['pr.created']?.({ message: buildPullRequestEvent() });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(reviewCache.get).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);

    const reviewCompleted = send.mock.calls[0]?.[0];
    const cacheHitAnalyticsEvent = send.mock.calls[1]?.[0];
    if (!reviewCompleted || !cacheHitAnalyticsEvent) {
      throw new Error('Expected review.completed and analytics.events publishes.');
    }

    expect(reviewCompleted).toMatchObject({
      topic: 'review.completed',
      key: '99',
      message: {
        eventId: 'evt-1',
        repositoryFullName: 'octo/repo',
        pullRequestNumber: 42,
        completedAt: now.toISOString(),
        cacheHit: true,
        reviewResult: cachedPayload.reviewResult,
        markdownSummary: cachedPayload.markdownSummary
      }
    });
    expect(cacheHitAnalyticsEvent).toMatchObject({
      topic: 'analytics.events',
      key: '99',
      message: {
        event_type: 'cache_hit',
        operation: 'review_completed_published_from_cache',
        event_time: now.toISOString(),
        cache_hit: true
      }
    });

    await service.stop();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(producerDisconnect).toHaveBeenCalledTimes(1);
  });

  it('invalidates review cache on forced synchronize before cache lookup', async () => {
    const connect = vi.fn(async () => undefined);
    const subscribe = vi.fn(async () => undefined);
    const disconnect = vi.fn(async () => undefined);
    const producerConnect = vi.fn(async () => undefined);
    const producerDisconnect = vi.fn(async () => undefined);
    const send = vi.fn(async () => undefined);
    let handlers: Record<string, (payload: { message: WebhookEvent }) => Promise<void> | void> = {};
    const run = vi.fn(
      async (options: {
        handlers: Record<string, (payload: { message: WebhookEvent }) => Promise<void> | void>;
      }) => {
        handlers = options.handlers;
      }
    );
    const consumer = { connect, subscribe, disconnect, run } as unknown as TypedConsumer<
      Record<string, WebhookEvent>
    >;
    const producer = {
      connect: producerConnect,
      disconnect: producerDisconnect,
      send
    } as unknown as TypedProducer<Record<string, unknown>>;
    const fetch = vi.fn(async (event: WebhookEvent) => {
      if (event.eventType !== 'pull_request') {
        throw new Error('Expected pull_request event.');
      }
      return [
        'diff --git a/src/service.ts b/src/service.ts',
        '--- a/src/service.ts',
        '+++ b/src/service.ts',
        '@@ -1,1 +1,2 @@',
        '-const v = 1;',
        `+const v = ${event.pullRequest.head.sha === 'forced-head-sha' ? 3 : 2};`,
        '+const z = 3;'
      ].join('\n');
    });
    const reviewCache: ReviewCache = {
      get: vi.fn(async () => null),
      set: vi.fn(async () => undefined),
      invalidate: vi.fn(async () => undefined)
    };

    const service = createDiffExtractorService({
      consumer,
      producer,
      diffFetcher: { fetch },
      reviewCache
    });
    await service.start();

    const synchronizedEvent = { ...buildPullRequestEvent(), action: 'synchronize' } as const;
    await handlers['pr.updated']?.({ message: synchronizedEvent });

    const forcedEvent: WebhookEvent = {
      ...synchronizedEvent,
      action: 'synchronize',
      forced: true,
      pullRequest: {
        ...synchronizedEvent.pullRequest,
        head: {
          ...synchronizedEvent.pullRequest.head,
          sha: 'forced-head-sha'
        }
      }
    };
    await handlers['pr.updated']?.({ message: forcedEvent });

    expect(reviewCache.invalidate).toHaveBeenCalledTimes(2);
    expect(reviewCache.get).toHaveBeenCalledTimes(2);
    expect(new Set(vi.mocked(reviewCache.invalidate).mock.calls.map(([diffHash]) => String(diffHash))).size).toBe(2);

    const invalidateCallOrder = vi.mocked(reviewCache.invalidate).mock.invocationCallOrder;
    const getCallOrder = vi.mocked(reviewCache.get).mock.invocationCallOrder;
    if (invalidateCallOrder[0] === undefined || getCallOrder[1] === undefined) {
      throw new Error('Expected cache invalidation and cache lookups to be invoked.');
    }

    expect(invalidateCallOrder[0]).toBeLessThan(getCallOrder[1]);

    await service.stop();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(producerDisconnect).toHaveBeenCalledTimes(1);
  });
});
