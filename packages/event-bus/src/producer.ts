import type { Producer, ProducerRecord } from 'kafkajs';

import { getCodecForTopic } from './codecs.js';
import { injectMessageHeaders } from './correlation.js';
import type { AnyTypedProducerMessage, TopicCodecs, TopicMap, TypedProducerMessage } from './types.js';

const toProducerRecord = <TTopics extends TopicMap, TTopic extends keyof TTopics & string>(
  input: TypedProducerMessage<TTopic, TTopics[TTopic]>,
  codecs?: TopicCodecs<TTopics>
): ProducerRecord => {
  const codec = getCodecForTopic(input.topic, codecs);

  return {
    topic: input.topic,
    messages: [
      {
        key: input.key ?? null,
        value: codec.encode(input.message),
        headers: injectMessageHeaders(input.headers),
        ...(input.partition !== undefined ? { partition: input.partition } : {}),
        ...(input.timestamp !== undefined ? { timestamp: input.timestamp } : {})
      }
    ]
  };
};

export class TypedProducer<TTopics extends TopicMap> {
  public constructor(
    private readonly producer: Producer,
    private readonly codecs?: TopicCodecs<TTopics>
  ) {}

  public connect(): Promise<void> {
    return this.producer.connect();
  }

  public disconnect(): Promise<void> {
    return this.producer.disconnect();
  }

  public async send<TTopic extends keyof TTopics & string>(
    input: TypedProducerMessage<TTopic, TTopics[TTopic]>
  ): Promise<void> {
    const record = toProducerRecord(input, this.codecs);
    await this.producer.send(record);
  }

  public async sendBatch(inputs: Array<AnyTypedProducerMessage<TTopics>>): Promise<void> {
    if (inputs.length === 0) {
      return;
    }

    const grouped = new Map<string, ProducerRecord['messages']>();

    for (const input of inputs) {
      const codec = getCodecForTopic(input.topic, this.codecs);
      const existingMessages = grouped.get(input.topic);
      const message = {
        key: input.key ?? null,
        value: codec.encode(input.message),
        headers: injectMessageHeaders(input.headers),
        ...(input.partition !== undefined ? { partition: input.partition } : {}),
        ...(input.timestamp !== undefined ? { timestamp: input.timestamp } : {})
      };

      if (existingMessages) {
        existingMessages.push(message);
      } else {
        grouped.set(input.topic, [message]);
      }
    }

    await this.producer.sendBatch({
      topicMessages: Array.from(grouped.entries()).map(([topic, messages]) => ({
        topic,
        messages
      }))
    });
  }
}
