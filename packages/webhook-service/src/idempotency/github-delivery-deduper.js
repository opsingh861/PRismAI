import { createClient } from 'redis';
const GITHUB_DELIVERY_KEY_PREFIX = 'webhook:github:delivery';
export const GITHUB_DELIVERY_DEDUP_TTL_SECONDS = 24 * 60 * 60;
export const buildGithubDeliveryDedupKey = (deliveryId) => `${GITHUB_DELIVERY_KEY_PREFIX}:${deliveryId}`;
class RedisGithubDeliveryDeduper {
    redis;
    constructor(redis) {
        this.redis = redis;
    }
    async markDeliveryProcessed(deliveryId) {
        const key = buildGithubDeliveryDedupKey(deliveryId);
        const setResult = await this.redis.set(key, '1', {
            EX: GITHUB_DELIVERY_DEDUP_TTL_SECONDS,
            NX: true
        });
        return setResult === null ? 'duplicate' : 'new';
    }
    async close() {
        await this.redis.quit();
    }
}
export const createRedisGithubDeliveryDeduper = async (redisUrl) => {
    const redis = createClient({ url: redisUrl });
    await redis.connect();
    return new RedisGithubDeliveryDeduper(redis);
};
