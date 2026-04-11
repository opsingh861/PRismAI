# Analytics Consumer

The **analytics-consumer** is the analytics data sink. It subscribes to the shared `analytics.events` Kafka topic, normalizes payloads, persists events to TimescaleDB in batches, and maintains Redis side-channel counters for real-time metrics.

**Package**: `packages/analytics-consumer`  
**Role**: Kafka consumer (no HTTP server)  
**Metrics port**: `9104` (env: `ANALYTICS_CONSUMER_METRICS_PORT`)

## Responsibilities

1. Subscribe to `analytics.events` with consumer group suffix `-analytics-consumer`
2. Parse and validate each event payload (snake_case, camelCase, or nested shapes all supported)
3. Batch valid events up to 200 rows or a 2-second interval (whichever comes first)
4. Batch-insert into the `review_events` TimescaleDB hypertable
5. Update Redis counters and leaderboard sorted set

## Allowed event types

Only the following `event_type` values are accepted; others are silently dropped:

- `pr_created`
- `pr_updated`
- `review_requested`
- `review_completed`
- `cache_hit`
- `cache_miss`
- `comment_posted`

## Payload normalization

Events arrive in different shapes from different services. The consumer resolves fields from multiple candidate keys:

| Field | Candidate keys |
|---|---|
| `repo_id` | `repo_id`, `repoId`, `repository.id` |
| `repo_owner` | `repo_owner`, `repoOwner`, `repository.owner`, `repository.owner.login` |
| `repo_name` | `repo_name`, `repoName`, `repository.name` |
| `event_type` | `event_type`, `eventType`, `type` |
| `event_time` | `event_time`, `eventTime`, `timestamp` |
| `pr_number` | `pr_number`, `prNumber`, `pull_request_number`, `pull_request.number` |

Events missing `repo_id`, `repo_owner`, `repo_name`, or `event_type` are dropped with a warning log.

## Batching and flushing

```
batchSize:       200 events (default, configurable)
flushInterval:   2000 ms (default, configurable)
```

Flush triggers when either limit is reached. During graceful shutdown, the remaining batch is flushed before disconnecting from Kafka and the database.

## TimescaleDB persistence

Events are inserted with a bulk `INSERT ... VALUES (...), (...)` query:

```sql
INSERT INTO review_events (
  event_time, event_id, repo_id, repo_owner, repo_name,
  pr_number, event_type, latency_ms, issue_count, cache_hit, payload
)
VALUES $1, $2, ..., $11::jsonb
ON CONFLICT (event_time, event_id) DO NOTHING
```

The `ON CONFLICT DO NOTHING` clause provides idempotency — if a Kafka consumer rebalance causes duplicate delivery, the duplicate rows are silently ignored.

## Redis side metrics

For every batch, the consumer updates Redis atomically using a pipeline:

| Key | Type | Updated by |
|---|---|---|
| `analytics:events:total` | String (INCR) | Every event |
| `analytics:events:type:{eventType}` | String (INCR) | Every event |
| `analytics:repo:{repoId}:volume` | String (INCR) | Every event |
| `analytics:prs:unique` | HyperLogLog (PFADD) | Events with `pr_number` |
| `analytics:repos:top` | Sorted set (ZADD) | Events with `repo_id` |

The sorted set leaderboard (`analytics:repos:top`) stores `owner/name` as the member and the volume counter as the score, enabling fast `ZRANGE` top-N queries.

::: warning
Redis metrics are non-authoritative convenience counters. All analytical queries for the dashboard are served from TimescaleDB, not Redis.
:::

## Running migrations

Before starting the consumer for the first time, run the database migrations:

```bash
pnpm --filter @prismai/analytics-consumer migrate
```

Migrations are tracked in a `schema_migrations` table and are idempotent.

## Environment variables

| Variable | Description |
|---|---|
| `ANALYTICS_CONSUMER_METRICS_PORT` | Prometheus metrics port |
| `KAFKA_BROKERS` | Kafka broker addresses |
| `KAFKA_TOPIC_ANALYTICS_EVENTS` | Subscribed topic |
| `DATABASE_URL` | TimescaleDB connection string |
| `TIMESCALE_SSL` | Enable TLS for database connection |
| `REDIS_URL` | Redis URL for counters |
