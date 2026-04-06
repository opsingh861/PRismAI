import { createClient, type RedisClientType } from 'redis';

export type DeliveryDeduplicationResult = 'new' | 'duplicate';

export interface GithubDeliveryDeduper {
  markDeliveryProcessed(deliveryId: string): Promise<DeliveryDeduplicationResult>;
  close(): Promise<void>;
}

const GITHUB_DELIVERY_KEY_PREFIX = 'webhook:github:delivery';
export const GITHUB_DELIVERY_DEDUP_TTL_SECONDS = 24 * 60 * 60;

export const buildGithubDeliveryDedupKey = (deliveryId: string): string =>
  `${GITHUB_DELIVERY_KEY_PREFIX}:${deliveryId}`;

class RedisGithubDeliveryDeduper implements GithubDeliveryDeduper {
  public constructor(private readonly redis: RedisClientType) {}

  public async markDeliveryProcessed(deliveryId: string): Promise<DeliveryDeduplicationResult> {
    const key = buildGithubDeliveryDedupKey(deliveryId);
    const setResult = await this.redis.set(key, '1', {
      EX: GITHUB_DELIVERY_DEDUP_TTL_SECONDS,
      NX: true
    });

    return setResult === null ? 'duplicate' : 'new';
  }

  public async close(): Promise<void> {
    await this.redis.quit();
  }
}

export const createRedisGithubDeliveryDeduper = async (
  redisUrl: string
): Promise<GithubDeliveryDeduper> => {
  const redis = createClient({ url: redisUrl });
  await redis.connect();
  return new RedisGithubDeliveryDeduper(redis as unknown as RedisClientType);
};
