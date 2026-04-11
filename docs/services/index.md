# Services Overview

PRismAI is composed of seven application services, each deployed as a separate Docker container and communicating exclusively through Apache Kafka topics.

## Service map

| Service | Package | Port | Kafka role |
|---|---|---|---|
| [Webhook Service](/services/webhook-service) | `@prismai/webhook-service` | 3001 | Producer → `pr.created`, `pr.updated`, `analytics.events` |
| [Diff Extractor](/services/diff-extractor) | `@prismai/diff-extractor` | — | Consumer ← `pr.*`; Producer → `review.requested`, `review.completed`, `analytics.events` |
| [Review Orchestrator](/services/review-orchestrator) | `@prismai/review-orchestrator` | — | Consumer ← `review.requested`; Producer → `review.completed`, `analytics.events` |
| [VCS Adapter](/services/vcs-adapter) | `@prismai/vcs-adapter` | — | Consumer ← `review.completed`; Producer → `analytics.events` |
| [Analytics Consumer](/services/analytics-consumer) | `@prismai/analytics-consumer` | — | Consumer ← `analytics.events`; writes TimescaleDB + Redis |
| [Analytics API](/services/analytics-api) | `@prismai/analytics-api` | 3004 | HTTP server; reads TimescaleDB + Redis |
| [Dashboard](/services/dashboard) | `@prismai/dashboard` | 3000 | React SPA served by Nginx; calls Analytics API |

## Shared packages

Two packages are not services but are imported by all services:

| Package | Purpose |
|---|---|
| `@prismai/shared` | Zod env validation, LLM client, review cache, OTel, Pino logging, Prometheus metrics |
| `@prismai/event-bus` | `TypedProducer` and `TypedConsumer` wrappers over KafkaJS with OTel context propagation |

## Lifecycle and graceful shutdown

Every service registers a `GracefulShutdownController` that listens for `SIGINT`/`SIGTERM`. On shutdown, services:

1. Stop consuming new Kafka messages
2. Flush any in-flight batches
3. Disconnect Kafka producer and consumer
4. Close Redis and PostgreSQL connections
5. Shut down the OpenTelemetry SDK

This ensures no messages are left un-acknowledged and no data is lost during rolling deploys.

## Health checks

Every HTTP-serving service exposes `GET /health → {"ok":true}` used by Docker Compose health checks and load-balancer probes.

## Metrics

Every service exposes `GET /metrics` (Prometheus text format) or a standalone metrics HTTP server on a dedicated port. Default Node.js runtime metrics (heap, event loop, GC) are collected automatically via `prom-client`.
