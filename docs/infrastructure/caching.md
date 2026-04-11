# Intelligent Caching

PRismAI uses a **content-addressable Redis cache** to avoid repeating expensive LLM review computations for identical pull request diffs.

## Why content-addressable?

Key-by-PR-number approaches fail when:
- A PR is closed and re-opened with the same changes
- A webhook is retried (duplicate delivery)
- A developer force-reverts a commit (diff is logically identical again)

Keying by the SHA-256 hash of the normalized diff content ensures the cache works correctly in all these cases.

## Cache key format

```
review:cache:{diff_hash}
```

Where `diff_hash` is computed as:

```ts
SHA256(JSON.stringify({
  baseSha,
  headSha,
  diffContexts: [/* normalized file → hunk → line structure */]
}))
```

The hash covers the actual content of changed lines — not just commit SHAs — so formatting-only changes that produce identical diffs still get cache hits.

## TTL policy

**Default TTL: 7 days (604800 seconds)** (configurable via `CACHE_TTL_SECONDS`).

TTL is set **only on write**, not refreshed on read. This avoids immortal cache entries for very active repositories.

## Hit / miss flow

```mermaid
flowchart TD
  A[diff-extractor receives event] --> B[Compute diff_hash]
  B --> C{Cache lookup}
  C -- Hit --> D[Emit review.completed with cacheHit:true]
  C -- Miss --> E[Emit review.requested]
  E --> F[review-orchestrator runs agents]
  F --> G[Emit review.completed]
  G --> H[Write result to cache]
```

### Cache hit

When a hit is found in diff-extractor:

1. The cached `ReviewCompletedCacheEnvelope` is deserialized
2. A `review.completed` event is emitted **immediately**, skipping the entire orchestration pipeline
3. A `cache_hit` analytics event is emitted

This means cache hits bypass LLM inference entirely — zero LLM cost, near-zero latency.

### Cache miss

When no cache entry exists:

1. The chunked diff is published to `review.requested`
2. review-orchestrator runs all three agents
3. The emit node writes the `ReviewResult` to the cache with the configured TTL
4. A `review.completed` event is emitted normally

## Force-push invalidation

When a PR receives a force-push (`action: "synchronize"` + `forced: true`), the cached review is no longer valid because the commit history was rewritten.

The diff-extractor:

1. Computes the hash of the new (force-pushed) diff
2. Invalidates the new hash (in case it happens to be cached from a previous identical push)
3. Also invalidates the hash from the **previous event** for the same PR (tracked in an in-memory map)

This two-hash invalidation prevents reviews based on superseded history from being served.

## Operational considerations

| Concern | Approach |
|---|---|
| **Redis unavailability** | Fail open — treat all lookups as misses; reviews continue without cache |
| **Memory pressure** | Monitor key cardinality; enforce Redis maxmemory + allkeys-lru eviction |
| **Hash stability** | Any change to the diff normalization logic changes all cache keys (effectively invalidates cache) |
| **Cache hit rate** | Tracked via `cache_hit` field in analytics events; visible in the dashboard Cache Hit Rate chart |

## Monitoring

The analytics dashboard's **Cache Hit Rate** page shows:
- Cache hits vs. cache misses over time
- Overall hit rate percentage for the selected range

The `analytics:events:type:cache_hit` Redis counter provides a real-time operational view.
