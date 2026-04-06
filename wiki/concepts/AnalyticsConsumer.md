---
title: Analytics Consumer
type: concept
status: draft
updated: 2026-04-06
tags: [analytics, kafka, timescaledb, redis]
---

## Summary
`packages/analytics-consumer` ingests Kafka `analytics.events`, normalizes payloads, persists events into TimescaleDB, and maintains Redis side-channel counters used for quick operational views.

See also: [Kafka Topology](./KafkaTopology.md), [Database Schema](./DatabaseSchema.md), [Observability Schema](./observability-schema.md), [ADR-003](../decisions/ADR-003.md).

## Runtime Responsibilities
1. Subscribe with consumer group suffix `-analytics-consumer`.
2. Parse event payloads from snake_case, camelCase, or nested `repository` / `pull_request` shapes.
3. Validate against allowed event types.
4. Batch writes to Timescale (`review_events`).
5. Update Redis counters and top repo leaderboard.

## Subscription and Batching
- Topic: `KAFKA_TOPIC_ANALYTICS_EVENTS` (default `analytics.events`).
- Default `batchSize`: `200`.
- Default flush interval: `2000ms`.
- Flush also runs during graceful shutdown.

## Parse and Validation Rules
Event is dropped when required fields are missing/invalid:
- `repo_id`
- `repo_owner`
- `repo_name`
- `event_type` (must be in allow-list)

`event_id` fallback: `${partition}:${offset}` when absent.

## Timescale Persistence
Rows are inserted with multi-value SQL into `review_events`:
- conflict policy: `ON CONFLICT (event_time, event_id) DO NOTHING`
- payload is retained as JSONB (`payload`) for backfill/debug and schema drift resilience.

Migration execution:
- `pnpm --filter @prismai/analytics-consumer migrate`
- migration state tracked in `schema_migrations`.

## Redis Side Metrics
For each row, consumer updates:
- `analytics:events:total`
- `analytics:events:type:<eventType>`
- `analytics:repo:<repoId>:volume`
- HyperLogLog unique PR set: `analytics:prs:unique`
- Sorted set leaderboard: `analytics:repos:top` (`owner/name` member, volume score)

These are non-authoritative convenience metrics; analytical queries come from Timescale.

## Failure Behavior
- Invalid payloads are ignored (not persisted, not counted).
- Service flushes pending batch before disconnecting Kafka/Redis/PG.
- Idempotency is enforced by `(event_time, event_id)` primary key conflict handling.
