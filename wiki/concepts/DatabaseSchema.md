---
title: Database Schema
type: concept
status: draft
updated: 2026-04-06
tags: [database, timescaledb, analytics]
---

## Summary
Analytics storage is implemented in TimescaleDB with:
- base hypertable: `review_events`
- continuous aggregate: `repo_stats`
- migration ledger: `schema_migrations`

See also: [Analytics Consumer](./AnalyticsConsumer.md), [Observability Schema](./observability-schema.md), [ADR-003](../decisions/ADR-003.md).

## `review_events` (hypertable)
Source migration: `packages/analytics-consumer/migrations/0001_review_events_hypertable.sql`

Columns:
- `event_time TIMESTAMPTZ` (partition/time dimension, default `NOW()`)
- `event_id TEXT`
- `repo_id BIGINT`
- `repo_owner TEXT`
- `repo_name TEXT`
- `pr_number INTEGER NULL`
- `event_type TEXT` (checked allow-list)
- `latency_ms DOUBLE PRECISION NULL`
- `issue_count INTEGER NULL`
- `cache_hit BOOLEAN NULL`
- `payload JSONB` (raw envelope)
- `created_at TIMESTAMPTZ` (ingest timestamp)

Constraints and indexes:
- PK: `(event_time, event_id)`
- event-type check constraint for approved analytics types
- indexes:
  - `(repo_id, event_time DESC)`
  - `(event_type, event_time DESC)`
  - partial `(cache_hit, event_time DESC) WHERE cache_hit IS NOT NULL`

## `repo_stats` (continuous aggregate)
Source migration: `packages/analytics-consumer/migrations/0002_repo_stats_continuous_aggregate.sql`

Aggregation grain: hourly bucket per repository.

Measures:
- `volume_events`
- `reviews_completed`
- `issues_found`
- `avg_latency_ms`
- `max_latency_ms`
- `cache_hits`
- `cache_misses`

Refresh policy:
- start offset: `30 days`
- end offset: `5 minutes`
- schedule: every `5 minutes`

Indexes:
- `(bucket DESC)`
- `(repo_id, bucket DESC)`

## API Query Mapping
`analytics-api` uses:
- `/api/analytics/summary` -> `repo_stats`
- `/api/analytics/volume` -> `repo_stats`
- `/api/analytics/issues` -> `repo_stats`
- `/api/analytics/repos/top` -> `repo_stats`
- `/api/analytics/cache-hit-rate` -> `repo_stats`
- `/api/analytics/latency` -> `review_events` (raw percentile math)

Date/window guardrails:
- max query range: `365` days
- bucket: `hour | day`
- top repos limit: `1..50`
