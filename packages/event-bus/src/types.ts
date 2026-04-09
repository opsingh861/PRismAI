import type { EachMessagePayload, IHeaders, KafkaMessage, ProducerRecord } from 'kafkajs';

export type TopicMap = Record<string, unknown>;

export interface TopicEvent<TTopic extends string, TPayload> {
  topic: TTopic;
  payload: TPayload;
}

export type TopicMapFromUnion<TEvents extends TopicEvent<string, unknown>> = {
  [K in TEvents['topic']]: Extract<TEvents, { topic: K }>['payload'];
};

export interface MessageCodec<TMessage> {
  encode(message: TMessage): Buffer;
  decode(buffer: Buffer): TMessage;
}

export type TopicCodecs<TTopics extends TopicMap> = Partial<{
  [K in keyof TTopics]: MessageCodec<TTopics[K]>;
}>;

export interface TypedProducerMessage<TTopic extends string, TMessage> {
  topic: TTopic;
  message: TMessage;
  key?: string;
  partition?: number;
  headers?: IHeaders;
  timestamp?: string;
}

export type AnyTypedProducerMessage<TTopics extends TopicMap> = {
  [K in keyof TTopics & string]: TypedProducerMessage<K, TTopics[K]>;
}[keyof TTopics & string];

export interface TypedConsumerMessage<TTopic extends string, TMessage> {
  topic: TTopic;
  partition: number;
  offset: string;
  timestamp: string;
  key: string | null;
  headers: IHeaders | undefined;
  correlationId: string | null;
  message: TMessage;
  rawMessage: KafkaMessage;
}

export type TypedMessageHandler<TTopic extends string, TMessage> = (
  payload: TypedConsumerMessage<TTopic, TMessage>,
  meta: Pick<EachMessagePayload, 'heartbeat' | 'pause'>
) => Promise<void> | void;

export type TopicHandlers<TTopics extends TopicMap> = Partial<{
  [K in keyof TTopics & string]: TypedMessageHandler<K, TTopics[K]>;
}>;

export interface TypedConsumerRunOptions<TTopics extends TopicMap> {
  handlers: TopicHandlers<TTopics>;
  throwOnUnhandled?: boolean;
}

export type SerializedProducerMessage<TTopic extends string> = Omit<ProducerRecord, 'messages'> & {
  topic: TTopic;
};
