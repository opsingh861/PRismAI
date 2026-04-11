# Database Schema

PRismAI uses **TimescaleDB** (PostgreSQL 16 with the TimescaleDB extension) for analytics storage. The schema consists of one hypertable, one continuous aggregate, and a migration ledger.

## Why TimescaleDB?

See [ADR-003](/decisions/adr-003-timescaledb) for the full rationale. The key benefits:

- SQL-compatible — works with standard Postgres tooling
- Hypertables partition data by time automatically for efficient range queries
- Continuous aggregates pre-compute hourly rollups with automatic refresh

## Tables

### `review_events` (hypertable)

The raw analytics event store. Partitioned by `event_time` (time dimension).

```sql
CREATE TABLE review_events (
  event_time  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),  -- Time partition column
  event_id    TEXT         NOT NULL,
  repo_id     BIGINT       NOT NULL,
  repo_owner  TEXT         NOT NULL,
  repo_name   TEXT         NOT NULL,
  pr_number   INTEGER,                              -- NULL for non-PR events
  event_type  TEXT         NOT NULL,                -- Validated against allow-list
  latency_ms  DOUBLE PRECISION,                     -- NULL when not applicable
  issue_count INTEGER,                              -- NULL when not applicable
  cache_hit   BOOLEAN,                              -- NULL when not applicable
  payload     JSONB        NOT NULL DEFAULT '{}',   -- Raw event envelope
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

  PRIMARY KEY (event_time, event_id)
);
```

**`event_type` allow-list:**
`pr_created`, `pr_updated`, `review_requested`, `review_completed`, `cache_hit`, `cache_miss`, `comment_posted`

**Indexes:**
| Index | Columns | Purpose |
|---|---|---|
| Primary key | `(event_time, event_id)` | Uniqueness + hypertable partition |
| `idx_review_events_repo_time` | `(repo_id, event_time DESC)` | Per-repo time-range queries |
| `idx_review_events_type_time` | `(event_type, event_time DESC)` | Event type filter queries |
| `idx_review_events_cache_hit_time` | `(cache_hit, event_time DESC)` WHERE `cache_hit IS NOT NULL` | Cache analytics |

### `repo_stats` (continuous aggregate)

A materialized hourly rollup over `review_events`, automatically maintained by TimescaleDB.

```sql
CREATE MATERIALIZED VIEW repo_stats
WITH (timescaledb.continuous) AS
SELECT
  time_bucket(INTERVAL '1 hour', event_time)           AS bucket,
  repo_id,
  repo_owner,
  repo_name,
  COUNT(*)                                              AS volume_events,
  COUNT(*) FILTER (WHERE event_type = 'review_completed') AS reviews_completed,
  SUM(COALESCE(issue_count, 0)) FILTER (WHERE event_type = 'review_completed') AS issues_found,
  AVG(latency_ms)  FILTER (WHERE latency_ms IS NOT NULL) AS avg_latency_ms,
  MAX(latency_ms)  FILTER (WHERE latency_ms IS NOT NULL) AS max_latency_ms,
  COUNT(*) FILTER (WHERE cache_hit IS TRUE)             AS cache_hits,
  COUNT(*) FILTER (WHERE cache_hit IS FALSE)            AS cache_misses
FROM review_events
GROUP BY bucket, repo_id, repo_owner, repo_name;
```

**Refresh policy:** start offset = 30 days, end offset = 5 minutes, schedule = every 5 minutes.  
This means data up to ~5 minutes ago is always reflected in the aggregate.

**Indexes:**
| Index | Columns |
|---|---|
| `idx_repo_stats_bucket` | `(bucket DESC)` |
| `idx_repo_stats_repo_bucket` | `(repo_id, bucket DESC)` |

### `schema_migrations`

Migration tracking table managed by the `migrate` script. Stores applied migration filenames and timestamps.

## API query mapping

| Endpoint | Source | Notes |
|---|---|---|
| `/api/analytics/summary` | `repo_stats` | SUM/AVG over selected range |
| `/api/analytics/volume` | `repo_stats` | `date_trunc` to hour or day |
| `/api/analytics/issues` | `repo_stats` | `date_trunc` to hour or day |
| `/api/analytics/repos/top` | `repo_stats` | GROUP BY repo, ORDER BY chosen metric |
| `/api/analytics/cache-hit-rate` | `repo_stats` | `date_trunc` to hour or day |
| `/api/analytics/latency` | `review_events` | Raw rows needed for `percentile_cont` |

## Running migrations

```bash
pnpm --filter @prismai/analytics-consumer migrate
```

Migration files live in `packages/analytics-consumer/migrations/`:
- `0001_review_events_hypertable.sql` — creates `review_events` hypertable and indexes
- `0002_repo_stats_continuous_aggregate.sql` — creates `repo_stats` continuous aggregate

Migrations are idempotent (`IF NOT EXISTS` / `if_not_exists => TRUE` throughout).

## Query guardrails

The Analytics API enforces these limits on all queries:

| Limit | Value |
|---|---|
| Maximum date range | 365 days |
| Minimum date range | start must be before end |
| Time bucket options | `hour` or `day` |
| Top repos limit | 1–50 (default: 10) |
