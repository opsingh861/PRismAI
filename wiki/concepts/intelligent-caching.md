---
title: Intelligent Caching
type: concept
status: draft
updated: 2026-04-06
tags: [cache, redis, diff-extractor, review]
---

## Summary
PRismAI uses a Redis content-addressable cache to avoid recomputing reviews for unchanged pull request diffs.

## Cache Keying
- Primary key format: `review:cache:{diff_hash}`.
- `diff_hash` is a SHA-256 hash of normalized diff content produced by diff-extractor.
- Identical effective diffs map to the same key, independent of event retries.
- Value payload should contain final review output and metadata (e.g., `generated_at`, source commit/PR context).

## TTL Policy
- Default TTL: **7 days** (`604800` seconds).
- Rationale:
  - Repeated CI cycles/retries commonly occur within days.
  - Limits stale accumulation in Redis and bounds memory usage.
- Expiry is refreshed only on write (`set`), not on read (`get`), to avoid immortal hot keys.

## Hit/Miss Flow
1. Diff-extractor computes `diff_hash`.
2. Cache lookup on `review:cache:{diff_hash}`.
3. **Hit**:
   - Skip publishing `review.requested`.
   - Reuse cached review result and continue pipeline via `review.completed`.
   - Emit cache-hit analytics/metrics event.
4. **Miss**:
   - Publish `review.requested` for fresh orchestration.
   - When review finalizes, store result in cache with 7-day TTL.
   - Emit cache-miss analytics/metrics event.

## Force-Push Invalidation
- On GitHub webhook events with `forced: true`, invalidate any cache entries tied to the previous diff/commit lineage for that PR.
- Intent: avoid serving reviews generated against superseded history after non-fast-forward updates.
- Invalidation must happen before subsequent cache lookup/publish for the forced update event.

## Operational Considerations
- **Observability**: track hit rate, miss rate, invalidation count, and stale-read incidents.
- **Safety**: fail open on Redis outages (continue uncached review path instead of blocking review generation).
- **Capacity**: monitor key cardinality and memory pressure; enforce eviction policy compatible with TTL-based entries.
- **Correctness**: keep diff normalization stable; hash drift from formatter/parser changes can reduce hit rate.
- **Abuse control**: cap cached payload size and guard against oversized diff artifacts.

