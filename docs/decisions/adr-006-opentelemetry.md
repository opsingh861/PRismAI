# ADR-006: OpenTelemetry First

**Status:** Accepted  
**Date:** 2026-04-06

## Context

A distributed system with seven services and three infrastructure components (Kafka, Redis, TimescaleDB) generates complex observability requirements. Ad-hoc logging and proprietary metrics SDKs would create fragmentation and vendor lock-in.

## Decision

Instrument all services using **OpenTelemetry (OTel) standards from the start**, before considering any specific observability backend.

Implementation choices:
- Use the OpenTelemetry Node.js SDK with auto-instrumentation for HTTP, Kafka, Redis, and PostgreSQL
- Export traces via OTLP (HTTP) — backend-agnostic
- Store trace context (trace ID, span ID) in log entries for correlation
- Propagate correlation IDs via Kafka message headers and OTel baggage

## Consequences

### Positive
- Backend-agnostic: swap Jaeger for Tempo, or Prometheus for Mimir, without changing service code
- Unified correlation between traces, metrics, and logs
- Auto-instrumentation covers most I/O without manual span creation
- Industry-standard approach; engineers already familiar with OTel

### Trade-offs
- Upfront instrumentation effort (SDK setup, signal propagation)
- OTel SDK adds process startup time and small memory overhead
- Requires a collector (or direct OTLP endpoint) in each environment

### Current state
- Tracing SDK is implemented and exported from `@prismai/shared`
- `initTracing()` is called in service startup paths
- HTTP/Kafka/Redis/PG auto-instrumentation is active
- OTLP endpoint defaults to `http://otel-collector:4318` in Docker Compose
