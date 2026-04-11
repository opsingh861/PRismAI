# ADR-002: Intelligent Caching Strategy

**Status:** Accepted  
**Date:** 2026-04-06

## Context

Review generation is the most expensive part of the PRismAI pipeline. Many PR updates reprocess unchanged or semantically equivalent diffs because of retries, duplicate events, or repeated orchestration cycles.

Without caching:
- Repeated LLM inference cost for identical diffs
- Increased end-to-end latency
- Avoidable load spikes during webhook retry storms

## Options considered

**Option 1: No cache**
- Always recompute reviews
- Zero implementation complexity
- Linear cost growth with event volume

**Option 2: PR-number/branch keyed cache**
- Key by `{repo_id}:{pr_number}`
- Simpler but incorrect: misses re-opened PRs with same diff, force-reverts
- Does not work across distinct PR numbers with identical changes

**Option 3: Content-addressable Redis cache (diff hash)**
- Key by `SHA256(normalized diff content + base/head SHAs)`
- Correct across retries, re-opens, and force-reverts
- Requires force-push invalidation logic

## Decision

Adopt **Option 3**: a Redis content-addressable cache keyed as `review:cache:{diff_hash}` with a **7-day TTL**.

Behavioral rules:
- Cache lookup in diff-extractor **before** publishing `review.requested`
- On hit: skip orchestration, emit `review.completed` directly
- On miss: run orchestration; write result to cache on completion
- On force-push (`forced: true`): invalidate current and previous diff hashes before continuing

## Consequences

### Positive
- Lower median and tail latency for repeated/unchanged diffs
- Reduced LLM and orchestration cost
- Better resilience during retry storms and bursty webhook traffic

### Trade-offs
- Additional cache consistency and invalidation logic
- Memory footprint management required in Redis
- Hash/normalization stability becomes a correctness and performance dependency

### Operational impact
- Must instrument cache hit/miss/invalidate metrics
- Must fail open when cache backend is degraded
- Requires periodic review of TTL and key cardinality against workload patterns
