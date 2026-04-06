---
title: Observability Schema
type: concept
status: draft
updated: 2026-04-06
tags: [observability, metrics, tracing, analytics]
---

## Summary
PRismAI observability currently combines:
- **Prometheus metrics** (service process/runtime and HTTP metrics endpoints),
- **TimescaleDB analytics events** (pipeline/domain events for dashboards),
- **OpenTelemetry tracing scaffolding** (implemented in shared package, not yet bootstrapped in service entrypoints).

See also: [Observability Model](./observability-model.md), [Analytics Consumer](./AnalyticsConsumer.md), [Database Schema](./DatabaseSchema.md), [ADR-003](../decisions/ADR-003.md), [ADR-006 OpenTelemetry First](../decisions/adr-006-otel-first.md).

## Signals and Sources
| Signal | Producer | Transport/Store | Consumer |
|---|---|---|---|
| Runtime metrics | `createServiceMetrics` / `createStandaloneMetricsServer` | Prometheus scrape (`/metrics`) | Prometheus + Grafana |
| Analytics events | Kafka `analytics.events` | TimescaleDB `review_events` + `repo_stats` aggregate | Analytics API + Dashboard |
| Traces | `initTracing` (shared helper) | OTLP HTTP exporter (`OTEL_EXPORTER_OTLP_ENDPOINT`) | Intended OTel collector backend |

## Metrics Wiring (Current)
- `analytics-api` exposes `/metrics` and is scraped by Prometheus (`monitoring/prometheus/prometheus.yml`).
- Other services expose standalone metrics ports via env vars (for example `ANALYTICS_CONSUMER_METRICS_PORT=9104`) but are **not currently in Prometheus scrape config**.
- Grafana is provisioned with a default Prometheus datasource (`monitoring/grafana/provisioning/datasources/prometheus.yml`).

## Analytics Event Schema (Kafka -> Timescale)
Accepted `event_type` values are enforced in consumer and DB:
- `pr_created`
- `pr_updated`
- `review_requested`
- `review_completed`
- `cache_hit`
- `cache_miss`
- `comment_posted`

Required logical fields:
- repository identity (`repo_id`, `repo_owner`, `repo_name`)
- event identity/time (`event_id`, `event_time`)
- type (`event_type`)

Optional fields:
- `pr_number`, `latency_ms`, `issue_count`, `cache_hit`, raw `payload`.

## OpenTelemetry Wiring (Current)
Implemented in `packages/shared/src/observability/tracing.ts`:
- `NodeSDK` with auto-instrumentation for HTTP, KafkaJS, Redis, ioredis, and PG.
- OTLP trace export endpoint normalization to `/v1/traces`.
- Environment controls via `OTEL_SERVICE_NAME`, `OTEL_EXPORTER_OTLP_ENDPOINT`, optional `OTEL_ENABLED`.

Current gap:
- `initTracing()` is exported but not called in service startup paths yet, so tracing is not active by default.

## Operational Notes
- Metrics and analytics are complementary: Prometheus handles short-window operational telemetry; Timescale-backed analytics powers historical PR/review dashboards.
- Redis is used both as a cache (analytics API) and as lightweight counters/top-repo state (analytics consumer), but Timescale remains source-of-truth for analytical queries.
