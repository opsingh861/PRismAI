# Analytics API

The **analytics-api** is a Fastify HTTP server that serves time-series analytics queries to the dashboard. It reads from TimescaleDB continuous aggregates (for aggregate metrics) and raw event rows (for latency percentiles), with Redis response caching.

**Package**: `packages/analytics-api`  
**HTTP port**: `3004` (env: `ANALYTICS_API_PORT`)  
**Framework**: Fastify

## Endpoints

All analytics endpoints are documented in detail in the [API Reference](/api-reference).

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/analytics/summary` | Totals: events, reviews, issues, latency, cache rate |
| `GET` | `/api/analytics/volume` | Time-series event volume |
| `GET` | `/api/analytics/issues` | Time-series issues found |
| `GET` | `/api/analytics/latency` | Time-series latency (avg, p50, p95, max) |
| `GET` | `/api/analytics/repos/top` | Top repositories by metric |
| `GET` | `/api/analytics/cache-hit-rate` | Time-series cache hit/miss rates |
| `GET` | `/health` | Liveness check |
| `GET` | `/metrics` | Prometheus metrics |

## Query parameters

Most endpoints accept the following filters:

| Parameter | Type | Default | Description |
|---|---|---|---|
| `start` | ISO-8601 string | now − 24h | Range start (inclusive) |
| `end` | ISO-8601 string | now | Range end (exclusive) |
| `bucket` | `hour` \| `day` | `hour` | Time aggregation granularity |
| `repoId` | positive integer | — | Filter to a single repository by numeric ID |
| `repoOwner` | string | — | Filter to repositories owned by this user/org |
| `repoName` | string | — | Filter to repositories with this name |

**Validation limits:**
- Maximum range: 365 days
- `start` must be before `end`
- Invalid values return `400 Bad Request` with a descriptive error message

## Data sources

| Endpoint | Source table |
|---|---|
| `/summary`, `/volume`, `/issues`, `/repos/top`, `/cache-hit-rate` | `repo_stats` (continuous aggregate, updated every 5 min) |
| `/latency` | `review_events` (raw, for accurate `percentile_cont` calculations) |

The `repo_stats` continuous aggregate is pre-computed at hourly granularity. The API uses `date_trunc` to optionally roll up to daily buckets at query time.

## Response caching

All `GET` analytics endpoints use Redis as a short-lived response cache (default TTL: 60 seconds). Cache keys are derived from the route name and sorted query parameters.

If Redis is unavailable at startup, the service logs a warning and continues without caching — it does not fail to start.

## Environment variables

| Variable | Description |
|---|---|
| `ANALYTICS_API_PORT` | HTTP listen port |
| `DATABASE_URL` | TimescaleDB connection string |
| `TIMESCALE_SSL` | Enable TLS for database connection |
| `REDIS_URL` | Redis URL for response caching |
| `CACHE_TTL_SECONDS` | Response cache TTL (capped at 60 s) |
