import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  connect: vi.fn(async () => undefined),
  quit: vi.fn(async () => 'OK'),
  set: vi.fn<
    (key: string, value: string, options: { EX: number; NX: true }) => Promise<'OK' | null>
  >()
}));

vi.mock('redis', () => ({
  createClient: vi.fn(() => ({
    connect: mocks.connect,
    quit: mocks.quit,
    set: mocks.set
  }))
}));

import {
  GITHUB_DELIVERY_DEDUP_TTL_SECONDS,
  buildGithubDeliveryDedupKey,
  createRedisGithubDeliveryDeduper
} from './github-delivery-deduper.js';

describe('github delivery deduper', () => {
  beforeEach(() => {
    mocks.connect.mockClear();
    mocks.quit.mockClear();
    mocks.set.mockClear();
  });

  it('builds delivery keys with expected prefix', () => {
    expect(buildGithubDeliveryDedupKey('abc-123')).toBe('webhook:github:delivery:abc-123');
  });

  it('marks a new delivery and returns duplicate when key already exists', async () => {
    mocks.set.mockResolvedValueOnce('OK').mockResolvedValueOnce(null);
    const deduper = await createRedisGithubDeliveryDeduper('redis://localhost:6379');

    await expect(deduper.markDeliveryProcessed('delivery-1')).resolves.toBe('new');
    await expect(deduper.markDeliveryProcessed('delivery-1')).resolves.toBe('duplicate');
    expect(mocks.set).toHaveBeenNthCalledWith(1, 'webhook:github:delivery:delivery-1', '1', {
      EX: GITHUB_DELIVERY_DEDUP_TTL_SECONDS,
      NX: true
    });

    await deduper.close();
    expect(mocks.connect).toHaveBeenCalledTimes(1);
    expect(mocks.quit).toHaveBeenCalledTimes(1);
  });
});
