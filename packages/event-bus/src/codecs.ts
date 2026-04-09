import type { MessageCodec, TopicCodecs, TopicMap } from './types.js';

export const jsonCodec = <TMessage>(): MessageCodec<TMessage> => ({
  encode(message) {
    return Buffer.from(JSON.stringify(message), 'utf8');
  },
  decode(buffer) {
    return JSON.parse(buffer.toString('utf8')) as TMessage;
  }
});

export const getCodecForTopic = <TTopics extends TopicMap, TTopic extends keyof TTopics & string>(
  topic: TTopic,
  codecs?: TopicCodecs<TTopics>
): MessageCodec<TTopics[TTopic]> => {
  const codec = codecs?.[topic];
  return codec ?? jsonCodec<TTopics[TTopic]>();
};
