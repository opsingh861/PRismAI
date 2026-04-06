---
title: ADR-002 Intelligent Caching Strategy
type: decision
status: accepted
updated: 2026-04-06
tags: [adr, cache, redis, performance]
---

## Context
Review generation is the most expensive part of the PRismAI pipeline. Many PR updates reprocess unchanged or semantically equivalent diffs because of retries, duplicate events, or repeated orchestration cycles.

Without caching, we pay repeated LLM and orchestration cost, increase end-to-end latency, and create avoidable load spikes.

## Options Considered
1. **No cache**  
   Always recompute reviews.
2. **PR-number/branch keyed cache**  
   Key by repository + PR number (or branch).
3. **Content-addressable Redis cache (diff hash)**  
   Key by normalized diff hash and apply bounded TTL with explicit invalidation paths.

## Decision
Adopt **Option 3**: a Redis content-addressable cache keyed as `review:cache:{diff_hash}` with a **7-day TTL**.

Behavioral rules:
- Cache lookup occurs in diff-extractor before publishing `review.requested`.
- On hit, skip orchestration and continue with cached `review.completed` semantics.
- On miss, run orchestration and write result on completion.
- On force-push (`forced: true`), invalidate affected cache lineage before handling the updated event.

## Consequences
### Positive
- Lower median and tail latency for repeated/unchanged diffs.
- Reduced LLM and orchestration cost.
- Better resilience during retry storms and bursty webhook traffic.

### Trade-offs
- Additional cache consistency and invalidation logic.
- Memory footprint management required in Redis.
- Hash/normalization stability becomes a correctness and performance dependency.

### Operational Impact
- Must instrument cache hit/miss/invalidate metrics.
- Must fail open when cache backend is degraded.
- Requires periodic review of TTL and key cardinality against workload patterns.

## Related
- [Intelligent Caching](../concepts/intelligent-caching.md)

