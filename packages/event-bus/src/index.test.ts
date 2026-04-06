import type { Consumer, ConsumerRunConfig, EachMessagePayload, KafkaMessage, Producer } from 'kafkajs';
import { describe, expect, it, vi } from 'vitest';

import { TypedConsumer, TypedProducer, type TopicMapFromUnion } from './index.js';

type ReviewEvents =
  | { topic: 'pr.created'; payload: { repoId: number; prNumber: number } }
  | { topic: 'review.requested'; payload: { reviewId: string; repoId: number } };

type Topics = TopicMapFromUnion<ReviewEvents>;

describe('TypedProducer', () => {
  it('serializes typed payloads per topic', async () => {
    const send = vi.fn(async () => []);
    const producer = {
      connect: vi.fn(async () => undefined),
      disconnect: vi.fn(async () => undefined),
      send,
      sendBatch: vi.fn(async () => [])
    } as unknown as Producer;

    const typedProducer = new TypedProducer<Topics>(producer);

    await typedProducer.send({
      topic: 'pr.created',
      key: 'repo-42',
      message: { repoId: 42, prNumber: 101 }
    });

    expect(send).toHaveBeenCalledTimes(1);
    const sentRecord = send.mock.calls[0]?.[0] as {
      topic: string;
      messages: Array<{ key?: string; value?: Buffer }>;
    };
    expect(sentRecord.topic).toBe('pr.created');
    expect(sentRecord.messages[0].key).toBe('repo-42');
    expect(sentRecord.messages[0].value?.toString('utf8')).toBe('{"repoId":42,"prNumber":101}');
    expect(sentRecord.messages[0].headers?.['x-correlation-id']).toBeDefined();
  });
});

describe('TypedConsumer', () => {
  it('routes decoded payload to the typed topic handler', async () => {
    let eachMessageHandler: ConsumerRunConfig['eachMessage'] | undefined;

    const consumer = {
      connect: vi.fn(async () => undefined),
      disconnect: vi.fn(async () => undefined),
      subscribe: vi.fn(async () => undefined),
      run: vi.fn(async (config: ConsumerRunConfig) => {
        eachMessageHandler = config.eachMessage;
      })
    } as unknown as Consumer;

    const typedConsumer = new TypedConsumer<Topics>(consumer);
    const handler = vi.fn(async () => undefined);

    await typedConsumer.run({
      handlers: {
        'pr.created': handler
      }
    });

    expect(eachMessageHandler).toBeTypeOf('function');
    if (!eachMessageHandler) {
      throw new Error('Expected eachMessage handler to be registered.');
    }

    const message = {
      key: Buffer.from('repo-42'),
      value: Buffer.from('{"repoId":42,"prNumber":101}'),
      headers: { traceId: Buffer.from('abc123') },
      timestamp: '171234',
      offset: '0',
      attributes: 0,
      size: 36
    } as KafkaMessage;

    const payload = {
      topic: 'pr.created',
      partition: 1,
      message,
      heartbeat: async () => undefined,
      pause: () => () => undefined
    } as EachMessagePayload;

    await eachMessageHandler(payload);

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0]).toMatchObject({
      topic: 'pr.created',
      message: { repoId: 42, prNumber: 101 },
      key: 'repo-42',
      partition: 1,
      correlationId: null
    });
  });

  it('parses correlation id header from consumed messages', async () => {
    let eachMessageHandler: ConsumerRunConfig['eachMessage'] | undefined;
    const consumer = {
      connect: vi.fn(async () => undefined),
      disconnect: vi.fn(async () => undefined),
      subscribe: vi.fn(async () => undefined),
      run: vi.fn(async (config: ConsumerRunConfig) => {
        eachMessageHandler = config.eachMessage;
      })
    } as unknown as Consumer;

    const typedConsumer = new TypedConsumer<Topics>(consumer);
    const handler = vi.fn(async () => undefined);
    await typedConsumer.run({ handlers: { 'pr.created': handler } });

    if (!eachMessageHandler) {
      throw new Error('Expected eachMessage handler to be registered.');
    }

    await eachMessageHandler({
      topic: 'pr.created',
      partition: 1,
      message: {
        key: Buffer.from('repo-42'),
        value: Buffer.from('{"repoId":42,"prNumber":101}'),
        headers: { 'x-correlation-id': Buffer.from('corr-123') },
        timestamp: '171234',
        offset: '0',
        attributes: 0,
        size: 36
      } as KafkaMessage,
      heartbeat: async () => undefined,
      pause: () => () => undefined
    } as EachMessagePayload);

    expect(handler.mock.calls[0]?.[0]).toMatchObject({ correlationId: 'corr-123' });
  });

  it('preserves correlation id header when provided by producer', async () => {
    const send = vi.fn(async () => []);
    const producer = {
      connect: vi.fn(async () => undefined),
      disconnect: vi.fn(async () => undefined),
      send,
      sendBatch: vi.fn(async () => [])
    } as unknown as Producer;
    const typedProducer = new TypedProducer<Topics>(producer);

    await typedProducer.send({
      topic: 'pr.created',
      key: 'repo-42',
      headers: { 'x-correlation-id': 'corr-999' },
      message: { repoId: 42, prNumber: 101 }
    });

    expect(send.mock.calls[0]?.[0]?.messages?.[0]?.headers?.['x-correlation-id']).toBe('corr-999');
  });
});
