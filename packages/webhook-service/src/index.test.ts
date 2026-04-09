import { createHmac } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const env = {
    LOG_LEVEL: 'silent',
    REDIS_URL: 'redis://localhost:6379',
    GITHUB_WEBHOOK_SECRET: 'test-secret',
    KAFKA_BROKERS: 'localhost:9092',
    KAFKA_CLIENT_ID: 'client',
    KAFKA_TOPIC_PR_CREATED: 'pr.created',
    KAFKA_TOPIC_PR_UPDATED: 'pr.updated',
    KAFKA_TOPIC_ANALYTICS_EVENTS: 'analytics.events'
  };

  const redisState = new Map<string, string>();

  const redisSet = vi.fn(
    async (
      key: string,
      value: string,
      options?: {
        EX?: number;
        NX?: boolean;
      }
    ) => {
      if (options?.NX === true && redisState.has(key)) {
        return null;
      }

      redisState.set(key, value);
      return 'OK';
    }
  );

  return {
    env,
    redisState,
    redisConnect: vi.fn(async () => undefined),
    redisQuit: vi.fn(async () => 'OK'),
    redisSet,
    producerConnect: vi.fn(async () => undefined),
    producerDisconnect: vi.fn(async () => undefined),
    producerSend: vi.fn(async () => undefined),
    createServiceMetrics: vi.fn(() => ({
      getMetricsPayload: vi.fn(async () => ({ contentType: 'text/plain', body: '' }))
    }))
  };
});

vi.mock('@prismai/shared', () => ({
  getEnv: () => mocks.env,
  createServiceMetrics: mocks.createServiceMetrics,
  createLoggerOptions: () => ({ level: mocks.env.LOG_LEVEL }),
  createServiceLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }),
  getActiveLogContext: () => ({})
}));

vi.mock('redis', () => ({
  createClient: vi.fn(() => ({
    connect: mocks.redisConnect,
    quit: mocks.redisQuit,
    set: mocks.redisSet
  }))
}));

vi.mock('kafkajs', () => ({
  Kafka: vi.fn().mockImplementation(() => ({
    producer: vi.fn(() => ({}))
  }))
}));

vi.mock('@prismai/event-bus', () => ({
  TypedProducer: class {
    public connect = mocks.producerConnect;
    public disconnect = mocks.producerDisconnect;
    public send = mocks.producerSend;
  }
}));

import { GITHUB_DELIVERY_DEDUP_TTL_SECONDS } from './idempotency/github-delivery-deduper.js';
import { createWebhookService } from './index.js';

describe('webhook delivery idempotency', () => {
  beforeEach(() => {
    mocks.redisState.clear();
    mocks.redisConnect.mockClear();
    mocks.redisQuit.mockClear();
    mocks.redisSet.mockClear();
    mocks.producerConnect.mockClear();
    mocks.producerDisconnect.mockClear();
    mocks.producerSend.mockClear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('deduplicates repeated deliveries using X-GitHub-Delivery with 24h TTL', async () => {
    const app = await createWebhookService();
    const payload = JSON.stringify({
      ref: 'refs/heads/main',
      before: 'abc',
      after: 'def',
      forced: false,
      repository: {
        id: 1,
        name: 'repo',
        full_name: 'owner/repo',
        default_branch: 'main',
        owner: {
          login: 'owner'
        }
      },
      commits: [],
      sender: {
        login: 'sender'
      }
    });

    const signature = `sha256=${createHmac('sha256', mocks.env.GITHUB_WEBHOOK_SECRET).update(payload).digest('hex')}`;
    const headers = {
      'content-type': 'application/json',
      'x-github-event': 'push',
      'x-github-delivery': 'delivery-123',
      'x-hub-signature-256': signature
    };

    const firstResponse = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers,
      payload
    });
    expect(firstResponse.statusCode).toBe(202);
    expect(firstResponse.json()).toMatchObject({
      status: 'accepted',
      deliveryId: 'delivery-123'
    });

    const secondResponse = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers,
      payload
    });
    expect(secondResponse.statusCode).toBe(200);
    expect(secondResponse.json()).toEqual({
      status: 'duplicate',
      deliveryId: 'delivery-123',
      message: "Duplicate delivery 'delivery-123' already processed within 24h."
    });

    expect(mocks.redisSet).toHaveBeenCalledWith('webhook:github:delivery:delivery-123', '1', {
      EX: GITHUB_DELIVERY_DEDUP_TTL_SECONDS,
      NX: true
    });

    await app.close();
    expect(mocks.redisQuit).toHaveBeenCalledTimes(1);
    expect(mocks.producerConnect).toHaveBeenCalledTimes(1);
    expect(mocks.producerDisconnect).toHaveBeenCalledTimes(1);
  });

  it('integrates webhook ingress to Kafka publish for created and updated pull_request paths', async () => {
    const app = await createWebhookService();
    const headers = {
      'content-type': 'application/json',
      'x-github-event': 'pull_request',
      'x-hub-signature-256': ''
    };

    const openedPayload = JSON.stringify({
      action: 'opened',
      repository: {
        id: 1,
        name: 'repo',
        full_name: 'owner/repo',
        default_branch: 'main',
        owner: {
          login: 'owner'
        }
      },
      pull_request: {
        id: 10,
        number: 99,
        title: 'Add feature',
        body: 'details',
        draft: false,
        state: 'open',
        user: { login: 'alice' },
        html_url: 'https://github.com/owner/repo/pull/99',
        base: { sha: 'abc', ref: 'main' },
        head: { sha: 'def', ref: 'feature' }
      }
    });
    const openedSignature = `sha256=${createHmac('sha256', mocks.env.GITHUB_WEBHOOK_SECRET)
      .update(openedPayload)
      .digest('hex')}`;
    const openedResponse = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        ...headers,
        'x-github-delivery': 'delivery-pr-opened',
        'x-hub-signature-256': openedSignature
      },
      payload: openedPayload
    });

    expect(openedResponse.statusCode).toBe(202);
    expect(openedResponse.json()).toMatchObject({
      status: 'accepted',
      deliveryId: 'delivery-pr-opened',
      publishedTopic: mocks.env.KAFKA_TOPIC_PR_CREATED
    });

    const updatedPayload = JSON.stringify({
      action: 'synchronize',
      repository: {
        id: 1,
        name: 'repo',
        full_name: 'owner/repo',
        default_branch: 'main',
        owner: {
          login: 'owner'
        }
      },
      pull_request: {
        id: 10,
        number: 99,
        title: 'Add feature',
        body: 'details',
        draft: false,
        state: 'open',
        user: { login: 'alice' },
        html_url: 'https://github.com/owner/repo/pull/99',
        base: { sha: 'abc', ref: 'main' },
        head: { sha: 'ghi', ref: 'feature' }
      }
    });
    const updatedSignature = `sha256=${createHmac('sha256', mocks.env.GITHUB_WEBHOOK_SECRET)
      .update(updatedPayload)
      .digest('hex')}`;
    const updatedResponse = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        ...headers,
        'x-github-delivery': 'delivery-pr-updated',
        'x-hub-signature-256': updatedSignature
      },
      payload: updatedPayload
    });

    expect(updatedResponse.statusCode).toBe(202);
    expect(updatedResponse.json()).toMatchObject({
      status: 'accepted',
      deliveryId: 'delivery-pr-updated',
      publishedTopic: mocks.env.KAFKA_TOPIC_PR_UPDATED
    });

    expect(mocks.producerSend).toHaveBeenCalledTimes(4);
    expect(mocks.producerSend).toHaveBeenNthCalledWith(1, {
      topic: mocks.env.KAFKA_TOPIC_PR_CREATED,
      key: '1:99',
      headers: { 'x-correlation-id': expect.any(String) },
      message: expect.objectContaining({
        eventType: 'pull_request',
        action: 'opened',
        deliveryId: 'delivery-pr-opened'
      })
    });
    expect(mocks.producerSend).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        topic: mocks.env.KAFKA_TOPIC_ANALYTICS_EVENTS,
        message: expect.objectContaining({
          event_type: 'pr_created',
          operation: 'webhook_accepted_published',
          kafka_topic: mocks.env.KAFKA_TOPIC_PR_CREATED
        })
      })
    );
    expect(mocks.producerSend).toHaveBeenNthCalledWith(3, {
      topic: mocks.env.KAFKA_TOPIC_PR_UPDATED,
      key: '1:99',
      headers: { 'x-correlation-id': expect.any(String) },
      message: expect.objectContaining({
        eventType: 'pull_request',
        action: 'synchronize',
        deliveryId: 'delivery-pr-updated'
      })
    });
    expect(mocks.producerSend).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({
        topic: mocks.env.KAFKA_TOPIC_ANALYTICS_EVENTS,
        message: expect.objectContaining({
          event_type: 'pr_updated',
          operation: 'webhook_accepted_published',
          kafka_topic: mocks.env.KAFKA_TOPIC_PR_UPDATED
        })
      })
    );

    await app.close();
  });
});
