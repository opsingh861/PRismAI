import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TypedConsumer, TypedProducer } from '@prismai/event-bus';
import type { ReviewResult } from '@prismai/shared';

import { createVcsAdapterService } from './service.js';
import type { VCSAdapter } from './vcs-adapter.js';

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
  CACHE_TTL_SECONDS: '604800',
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

const buildReviewResult = (): ReviewResult => ({
  reviewId: 'review-1',
  eventId: 'evt-1',
  repositoryFullName: 'octo/repo',
  pullRequestNumber: 42,
  decision: 'request_changes',
  summary: 'Fix the highlighted issues.',
  issues: [
    {
      path: 'src/index.ts',
      line: 12,
      severity: 'error',
      title: 'Unsafe call',
      message: 'Input is not validated.',
      suggestion: 'Validate input before use.'
    },
    {
      path: 'src/unused.ts',
      severity: 'warning',
      title: 'Unused code',
      message: 'Consider removing dead code.'
    }
  ],
  model: 'test-model',
  latencyMs: 25,
  createdAt: '2025-01-01T00:00:00.000Z'
});

describe('VcsAdapterService', () => {
  beforeEach(() => {
    process.env = { ...baseEnv, ...envFixture };
  });

  afterEach(() => {
    process.env = baseEnv;
  });

  it('consumes review.completed and publishes comments, check status, and analytics', async () => {
    const consumerConnect = vi.fn(async () => undefined);
    const consumerSubscribe = vi.fn(async () => undefined);
    const consumerDisconnect = vi.fn(async () => undefined);
    let handlers: Record<string, (payload: { message: unknown; key: string | null }) => Promise<void> | void> =
      {};
    const consumerRun = vi.fn(
      async (options: {
        handlers: Record<
          string,
          (payload: { message: unknown; key: string | null }) => Promise<void> | void
        >;
      }) => {
        handlers = options.handlers;
      }
    );
    const producerConnect = vi.fn(async () => undefined);
    const producerDisconnect = vi.fn(async () => undefined);
    const producerSend = vi.fn(async () => undefined);
    const postInlineComment = vi.fn(async () => ({ provider: 'github', commentId: '1' }));
    const postSummaryComment = vi.fn(async () => ({ provider: 'github', commentId: '2' }));
    const updateCheckStatus = vi.fn(async () => ({ provider: 'github', checkId: '3' }));

    const consumer = {
      connect: consumerConnect,
      subscribe: consumerSubscribe,
      disconnect: consumerDisconnect,
      run: consumerRun
    } as unknown as TypedConsumer<Record<string, unknown>>;
    const producer = {
      connect: producerConnect,
      disconnect: producerDisconnect,
      send: producerSend
    } as unknown as TypedProducer<Record<string, unknown>>;
    const adapter = {
      postInlineComment,
      postSummaryComment,
      updateCheckStatus
    } as unknown as VCSAdapter;

    const service = createVcsAdapterService({ consumer, producer, adapter, checkName: 'PRismAI' });
    await service.start();

    expect(consumerConnect).toHaveBeenCalledTimes(1);
    expect(producerConnect).toHaveBeenCalledTimes(1);
    expect(consumerSubscribe).toHaveBeenCalledWith('review.completed');
    expect(handlers['review.completed']).toBeTypeOf('function');

    await handlers['review.completed']?.({
      key: '77',
      message: {
        eventId: 'evt-1',
        repositoryFullName: 'octo/repo',
        pullRequestNumber: 42,
        baseSha: 'base-sha',
        headSha: 'head-sha',
        diffHash: 'diff',
        completedAt: '2025-01-01T00:00:05.000Z',
        cacheHit: false,
        reviewResult: buildReviewResult(),
        markdownSummary: '## Review summary'
      }
    });

    expect(postInlineComment).toHaveBeenCalledTimes(1);
    expect(postInlineComment).toHaveBeenCalledWith(
      expect.objectContaining({
        repository: { owner: 'octo', name: 'repo' },
        changeRequest: { number: 42 },
        location: {
          path: 'src/index.ts',
          line: 12,
          side: 'right',
          commitSha: 'head-sha'
        }
      })
    );
    expect(postSummaryComment).toHaveBeenCalledTimes(1);
    expect(postSummaryComment).toHaveBeenCalledWith(
      expect.objectContaining({
        body: '## Review summary'
      })
    );
    expect(updateCheckStatus).toHaveBeenCalledTimes(1);
    expect(updateCheckStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        checkName: 'PRismAI',
        status: 'completed',
        conclusion: 'failure'
      })
    );
    expect(producerSend).toHaveBeenCalledTimes(2);
    expect(producerSend.mock.calls[0]?.[0]).toMatchObject({
      topic: 'analytics.events',
      key: '77',
      message: {
        event_type: 'comment_posted',
        operation: 'vcs_comments_published',
        inline_posted: 1,
        inline_skipped: 1,
        summary_posted: true,
        outcome: 'success'
      }
    });
    expect(producerSend.mock.calls[1]?.[0]).toMatchObject({
      topic: 'analytics.events',
      key: '77',
      message: {
        event_type: 'review_completed',
        operation: 'vcs_check_status_updated',
        check_status_updated: true
      }
    });

    await service.stop();
    expect(consumerDisconnect).toHaveBeenCalledTimes(1);
    expect(producerDisconnect).toHaveBeenCalledTimes(1);
  });

  it('emits analytics and throws explicit error on partial failures', async () => {
    let handlers: Record<string, (payload: { message: unknown; key: string | null }) => Promise<void> | void> =
      {};
    const consumer = {
      connect: vi.fn(async () => undefined),
      subscribe: vi.fn(async () => undefined),
      disconnect: vi.fn(async () => undefined),
      run: vi.fn(
        async (options: {
          handlers: Record<
            string,
            (payload: { message: unknown; key: string | null }) => Promise<void> | void
          >;
        }) => {
          handlers = options.handlers;
        }
      )
    } as unknown as TypedConsumer<Record<string, unknown>>;
    const producerSend = vi.fn(async () => undefined);
    const producer = {
      connect: vi.fn(async () => undefined),
      disconnect: vi.fn(async () => undefined),
      send: producerSend
    } as unknown as TypedProducer<Record<string, unknown>>;
    const adapter = {
      postInlineComment: vi.fn(async () => {
        throw new Error('inline failed');
      }),
      postSummaryComment: vi.fn(async () => ({ provider: 'github', commentId: '9' })),
      updateCheckStatus: vi.fn(async () => {
        throw new Error('check endpoint unavailable');
      })
    } as unknown as VCSAdapter;

    const service = createVcsAdapterService({ consumer, producer, adapter });
    await service.start();

    await expect(
      handlers['review.completed']?.({
        key: '77',
        message: {
          eventId: 'evt-2',
          repositoryFullName: 'octo/repo',
          pullRequestNumber: 42,
          baseSha: 'base-sha',
          headSha: 'head-sha',
          diffHash: 'diff',
          completedAt: '2025-01-01T00:00:05.000Z',
          cacheHit: true,
          reviewResult: buildReviewResult()
        }
      })
    ).rejects.toThrow('Failed to publish one or more VCS side effects.');

    expect(producerSend).toHaveBeenCalledTimes(2);
    const commentsEvent = producerSend.mock.calls[0]?.[0];
    expect(commentsEvent).toMatchObject({
      topic: 'analytics.events',
      message: {
        event_type: 'comment_posted',
        inline_posted: 0,
        inline_failed: 1,
        inline_skipped: 1,
        summary_posted: true,
        outcome: 'failure'
      }
    });
    expect(commentsEvent?.message.error).toContain('Inline comment publish failed: inline failed');
    expect(commentsEvent?.message.error).toContain(
      'Check status update failed: check endpoint unavailable'
    );
    const checkEvent = producerSend.mock.calls[1]?.[0];
    expect(checkEvent).toMatchObject({
      topic: 'analytics.events',
      message: {
        event_type: 'review_completed',
        check_status_updated: false,
        overall_outcome: 'failure'
      }
    });
    expect(checkEvent?.message.check_error).toContain('Check status update failed: check endpoint unavailable');

    await service.stop();
  });
});
