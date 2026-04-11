# Observability

PRismAI implements all three pillars of observability — **distributed traces**, **metrics**, and **structured logs** — across every service.

## Distributed tracing (OpenTelemetry)

All services use the OpenTelemetry Node.js SDK (`packages/shared/src/observability/tracing.ts`) with automatic instrumentation for:

| Library | Instrumented operations |
|---|---|
| HTTP (`http`/`https`) | Incoming requests, outgoing API calls |
| KafkaJS | Producer sends, consumer message processing |
| Redis | `GET`, `SET`, `DEL`, pipeline operations |
| PostgreSQL (`pg`) | SQL queries and connection lifecycle |

### Configuration

| Variable | Default | Description |
|---|---|---|
| `OTEL_ENABLED` | `true` | Set `false` to disable tracing entirely |
| `OTEL_SERVICE_NAME` | `prismai` | Service name in trace spans |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://localhost:4318` | OTLP HTTP collector endpoint |

The service automatically appends `/v1/traces` to the endpoint if not already present.

### Correlation IDs

A correlation ID (the GitHub delivery ID) is propagated from the webhook-service through the entire pipeline:

1. **webhook-service**: sets `x-correlation-id` Kafka header = GitHub delivery ID
2. **event-bus**: injects header into every produced message; extracts from consumed messages
3. **OpenTelemetry baggage**: stored as `prismai.correlation_id`
4. **Logging**: retrieved via `getActiveLogContext()` and injected into every log entry

This allows any log line or trace span to be linked back to the originating GitHub webhook.

### Custom spans

The webhook-service creates explicit spans for the critical `webhook.publish` operation with semantic attributes:

```
webhook.delivery_id
webhook.event_type
webhook.action
webhook.repository_id
webhook.repository_full_name
messaging.destination     (Kafka topic)
analytics.event_type
```

## Metrics (Prometheus)

Each service exposes a `/metrics` endpoint (Prometheus text format) using `prom-client`.

### Metrics ports

| Service | Metrics port |
|---|---|
| webhook-service | `9101` (`/metrics` on the main port 3001) |
| diff-extractor | `9102` (standalone HTTP server) |
| review-orchestrator | `9103` (standalone HTTP server) |
| analytics-consumer | `9104` (standalone HTTP server) |
| analytics-api | via main port 3004 `/metrics` |
| vcs-adapter | `9106` (standalone HTTP server) |

All services collect default Node.js runtime metrics:

- `process_cpu_seconds_total`
- `process_heap_bytes`
- `nodejs_eventloop_lag_seconds`
- `nodejs_active_handles_total`
- HTTP request duration histograms (for Fastify services)

### Prometheus configuration

Prometheus scrapes the Analytics API at `http://analytics-api:3004/metrics`. To add other services, update `monitoring/prometheus/prometheus.yml`.

### Grafana

Grafana (port `3005`) is provisioned with the Prometheus datasource automatically. Log in with `admin/admin` and import dashboards for Node.js runtime metrics.

## Structured logging (Pino)

Every service uses Pino for JSON-structured logging.

### Log format

```json
{
  "level": "info",
  "time": "2026-04-11T09:00:00.000Z",
  "service": "webhook_service",
  "message": "Published webhook event",
  "correlationId": "abc-123",
  "traceId": "0af7651916cd43dd8448eb211c80319c",
  "spanId": "b7ad6b7169203331",
  "eventId": "uuid-here",
  "topic": "pr.created"
}
```

### Configuration

| Variable | Description |
|---|---|
| `LOG_LEVEL` | `trace`, `debug`, `info`, `warn`, `error`, `fatal` (default: `info`) |

### Context injection

The `getActiveLogContext()` helper extracts the current OTel trace/span IDs and correlation ID from OTel context and returns them for spreading into log arguments:

```ts
logger.info({ ...getActiveLogContext(), eventId }, 'Event processed');
```

This ensures every log line in an active OTel span automatically carries trace linkage.

## Analytics events (TimescaleDB)

Beyond the three pillars above, PRismAI maintains a **domain analytics layer** in TimescaleDB. This tracks business-level events (reviews completed, issues found, latency, cache rates) that are too high-level for Prometheus but too specific for distributed traces.

These analytics events are visible in the [Dashboard](/services/dashboard) and queryable via the [Analytics API](/api-reference).

## Health checks

Every HTTP service exposes:
```
GET /health → 200 {"ok":true}
```

Docker Compose health checks use these endpoints to gate dependent service startup.
