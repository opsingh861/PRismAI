import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RedisClientType } from 'redis';

import {
  buildReviewCacheKey,
  createReviewCache,
  REVIEW_CACHE_DEFAULT_TTL_SECONDS,
  REVIEW_CACHE_KEY_PREFIX,
  type ReviewCompletedCacheEnvelope
} from './review-cache.js';

const baseEnv = process.env;

const buildCachedPayload = (): ReviewCompletedCacheEnvelope => ({
  reviewResult: {
    reviewId: 'review-1',
    eventId: 'event-1',
    repositoryFullName: 'octo/repo',
    pullRequestNumber: 42,
    decision: 'comment',
    summary: 'Looks good overall.',
    issues: [],
    model: 'test-model',
    latencyMs: 123,
    createdAt: '2024-10-01T00:00:00.000Z'
  },
  markdownSummary: '## Summary\nLooks good overall.'
});

const createRedisMock = () => ({
  get: vi.fn(async () => null as string | null),
  set: vi.fn(async () => 'OK'),
  del: vi.fn(async () => 1)
});

describe('review-cache', () => {
  beforeEach(() => {
    process.env = { ...baseEnv };
  });

  afterEach(() => {
    process.env = baseEnv;
  });

  it('builds review cache keys using the shared prefix', () => {
    expect(buildReviewCacheKey('abc123')).toBe(`${REVIEW_CACHE_KEY_PREFIX}:abc123`);
  });

  it('returns null for cache misses', async () => {
    const redis = createRedisMock();
    const cache = createReviewCache(redis as unknown as RedisClientType);

    await expect(cache.get('missing-hash')).resolves.toBeNull();
    expect(redis.get).toHaveBeenCalledWith(buildReviewCacheKey('missing-hash'));
  });

  it('returns cached payload for cache hits', async () => {
    const payload = buildCachedPayload();
    const redis = createRedisMock();
    redis.get.mockResolvedValueOnce(JSON.stringify(payload));
    const cache = createReviewCache(redis as unknown as RedisClientType);

    await expect(cache.get('hit-hash')).resolves.toEqual(payload);
    expect(redis.get).toHaveBeenCalledWith(buildReviewCacheKey('hit-hash'));
  });

  it('returns null when cached payload is invalid JSON', async () => {
    const redis = createRedisMock();
    redis.get.mockResolvedValueOnce('{invalid-json');
    const cache = createReviewCache(redis as unknown as RedisClientType);

    await expect(cache.get('bad-json-hash')).resolves.toBeNull();
  });

  it('sets payload with explicit TTL option', async () => {
    const payload = buildCachedPayload();
    const redis = createRedisMock();
    const cache = createReviewCache(redis as unknown as RedisClientType, { ttlSeconds: 15 });

    await cache.set('ttl-option-hash', payload);

    expect(redis.set).toHaveBeenCalledWith(buildReviewCacheKey('ttl-option-hash'), JSON.stringify(payload), {
      EX: 15
    });
  });

  it('sets payload with env TTL when option is not provided', async () => {
    process.env.CACHE_TTL_SECONDS = '30';
    const payload = buildCachedPayload();
    const redis = createRedisMock();
    const cache = createReviewCache(redis as unknown as RedisClientType);

    await cache.set('ttl-env-hash', payload);

    expect(redis.set).toHaveBeenCalledWith(buildReviewCacheKey('ttl-env-hash'), JSON.stringify(payload), {
      EX: 30
    });
  });

  it('falls back to default TTL when env TTL is invalid', async () => {
    process.env.CACHE_TTL_SECONDS = '0';
    const payload = buildCachedPayload();
    const redis = createRedisMock();
    const cache = createReviewCache(redis as unknown as RedisClientType);

    await cache.set('ttl-default-hash', payload);

    expect(redis.set).toHaveBeenCalledWith(buildReviewCacheKey('ttl-default-hash'), JSON.stringify(payload), {
      EX: REVIEW_CACHE_DEFAULT_TTL_SECONDS
    });
  });

  it('invalidates cached payload by deleting the key', async () => {
    const redis = createRedisMock();
    const cache = createReviewCache(redis as unknown as RedisClientType);

    await cache.invalidate('invalidate-hash');

    expect(redis.del).toHaveBeenCalledWith(buildReviewCacheKey('invalidate-hash'));
  });
});
