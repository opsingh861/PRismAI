import type { ReviewResult } from '../types/review-result.js';
import type { RedisClientType } from 'redis';

export const REVIEW_CACHE_KEY_PREFIX = 'review:cache';
export const REVIEW_CACHE_DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface ReviewCompletedCacheEnvelope {
  reviewResult: ReviewResult;
  markdownSummary?: string;
}

export interface ReviewCache {
  get(diffHash: string): Promise<ReviewCompletedCacheEnvelope | null>;
  set(diffHash: string, payload: ReviewCompletedCacheEnvelope): Promise<void>;
  invalidate(diffHash: string): Promise<void>;
}

export interface ReviewCacheOptions {
  ttlSeconds?: number;
}

const isPositiveInteger = (value: number): boolean => Number.isInteger(value) && value > 0;

const resolveTtlSeconds = (ttlSeconds?: number): number => {
  if (ttlSeconds !== undefined) {
    if (!isPositiveInteger(ttlSeconds)) {
      throw new Error('Review cache TTL must be a positive integer.');
    }
    return ttlSeconds;
  }

  const configuredTtl = Number.parseInt(process.env.CACHE_TTL_SECONDS ?? '', 10);
  return isPositiveInteger(configuredTtl) ? configuredTtl : REVIEW_CACHE_DEFAULT_TTL_SECONDS;
};

export const buildReviewCacheKey = (diffHash: string): string => `${REVIEW_CACHE_KEY_PREFIX}:${diffHash}`;

export class RedisReviewCache implements ReviewCache {
  private readonly ttlSeconds: number;

  public constructor(
    private readonly redis: RedisClientType,
    options: ReviewCacheOptions = {}
  ) {
    this.ttlSeconds = resolveTtlSeconds(options.ttlSeconds);
  }

  public async get(diffHash: string): Promise<ReviewCompletedCacheEnvelope | null> {
    const cached = await this.redis.get(buildReviewCacheKey(diffHash));
    if (!cached) {
      return null;
    }

    try {
      return JSON.parse(cached) as ReviewCompletedCacheEnvelope;
    } catch {
      return null;
    }
  }

  public async set(diffHash: string, payload: ReviewCompletedCacheEnvelope): Promise<void> {
    await this.redis.set(buildReviewCacheKey(diffHash), JSON.stringify(payload), {
      EX: this.ttlSeconds
    });
  }

  public async invalidate(diffHash: string): Promise<void> {
    await this.redis.del(buildReviewCacheKey(diffHash));
  }
}

export const createReviewCache = (
  redis: RedisClientType,
  options: ReviewCacheOptions = {}
): ReviewCache => new RedisReviewCache(redis, options);
