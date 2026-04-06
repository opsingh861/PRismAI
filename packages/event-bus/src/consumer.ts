import type {
  Consumer,
  ConsumerRunConfig,
  EachMessagePayload,
  KafkaMessage
} from 'kafkajs';
import { context } from '@opentelemetry/api';

import { getCodecForTopic } from './codecs.js';
import {
  extractMessageContext,
  getCorrelationIdFromHeaders,
  headerToString
} from './correlation.js';
import type {
  TopicCodecs,
  TopicHandlers,
  TopicMap,
  TypedConsumerMessage,
  TypedMessageHandler,
  TypedConsumerRunOptions
} from './types.js';

const parseMessage = <TTopics extends TopicMap, TTopic extends keyof TTopics & string>(
  topic: TTopic,
  rawMessage: KafkaMessage,
  partition: number,
  codecs?: TopicCodecs<TTopics>
): TypedConsumerMessage<TTopic, TTopics[TTopic]> => {
  const encoded = rawMessage.value;
  if (!encoded) {
    throw new Error(`Message on topic "${topic}" did not contain a payload.`);
  }

  const codec = getCodecForTopic(topic, codecs);

  return {
    topic,
    partition,
    offset: rawMessage.offset,
    timestamp: rawMessage.timestamp,
    key: headerToString(rawMessage.key ?? undefined),
    headers: rawMessage.headers,
    correlationId: getCorrelationIdFromHeaders(rawMessage.headers),
    message: codec.decode(encoded),
    rawMessage
  };
};

export class TypedConsumer<TTopics extends TopicMap> {
  public constructor(
    private readonly consumer: Consumer,
    private readonly codecs?: TopicCodecs<TTopics>
  ) {}

  public connect(): Promise<void> {
    return this.consumer.connect();
  }

  public disconnect(): Promise<void> {
    return this.consumer.disconnect();
  }

  public subscribe<TTopic extends keyof TTopics & string>(
    topic: TTopic,
    options?: { fromBeginning?: boolean }
  ): Promise<void> {
    return this.consumer.subscribe({
      topic,
      ...(options?.fromBeginning !== undefined ? { fromBeginning: options.fromBeginning } : {})
    });
  }

  public run(
    options: TypedConsumerRunOptions<TTopics> & Omit<ConsumerRunConfig, 'eachMessage' | 'eachBatch'>
  ): Promise<void> {
    const { handlers, throwOnUnhandled, ...consumerOptions } = options;

    return this.consumer.run({
      ...consumerOptions,
      eachMessage: async (payload: EachMessagePayload) => {
        const topic = payload.topic as keyof TTopics & string;
        const typedHandlers = handlers as TopicHandlers<TTopics>;
        const handler = typedHandlers[topic] as
          | TypedMessageHandler<keyof TTopics & string, TTopics[keyof TTopics & string]>
          | undefined;

        if (!handler) {
          if (throwOnUnhandled) {
            throw new Error(`No handler registered for topic "${payload.topic}".`);
          }
          return;
        }

        const activeContext = extractMessageContext(payload.message.headers);
        await context.with(activeContext, async () => {
          const parsedMessage = parseMessage(topic, payload.message, payload.partition, this.codecs);

          await handler(parsedMessage, {
            heartbeat: payload.heartbeat,
            pause: payload.pause
          });
        });
      }
    });
  }
}
