# Webhook Service

The **webhook-service** is the entry point for all external traffic. It receives GitHub webhook events, validates their authenticity, deduplicates retries, normalizes the payload, and publishes typed events to Kafka.

**Package**: `packages/webhook-service`  
**HTTP port**: `3001` (env: `WEBHOOK_SERVICE_PORT`)  
**Metrics port**: `9101` (env: `WEBHOOK_SERVICE_METRICS_PORT`)  
**Framework**: Fastify

## Responsibilities

1. Validate `X-Hub-Signature-256` HMAC-SHA256 signature on every request
2. Deduplicate webhook deliveries within a 24-hour window using Redis
3. Normalize the raw GitHub JSON payload into a typed `WebhookEvent`
4. Publish to the correct Kafka topic (`pr.created` or `pr.updated`)
5. Emit an analytics event to `analytics.events` for each accepted delivery

## HTTP endpoints

| Method | Path | Description |
|---|---|---|
| `POST` | `/webhooks/github` | Main webhook receiver |
| `GET` | `/health` | Liveness check → `{"ok":true}` |
| `GET` | `/metrics` | Prometheus metrics |

## Webhook validation

The service reads the raw request body as a `Buffer` before any JSON parsing. It computes `HMAC-SHA256(body, secret)` and compares it with the `X-Hub-Signature-256` header using Node.js `crypto.timingSafeEqual` to prevent timing attacks.

```
sha256=<hex-digest>
```

Requests with a missing or invalid signature return `401 Unauthorized`.

## Idempotency / deduplication

GitHub retries webhook deliveries on network errors. To prevent double-processing, the service stores each `X-GitHub-Delivery` ID in Redis with a 24-hour TTL. Duplicate deliveries receive `200 { status: "duplicate" }` without re-publishing to Kafka.

## Event normalization

The raw GitHub JSON payload is transformed into a canonical `WebhookEvent` type by `github-normalizer.ts`. The normalizer:

- Extracts repository identity (`id`, `owner`, `name`, `fullName`)
- Extracts pull request identity (`number`, `action`, `base.sha`, `head.sha`)
- Tags the event with a UUID `eventId` and `receivedAt` timestamp
- Rejects unrecognized event types with a descriptive error

## Kafka publishing

On successful validation, deduplication, and normalization:

- `action === "opened"` → publishes to `KAFKA_TOPIC_PR_CREATED`
- Any other action → publishes to `KAFKA_TOPIC_PR_UPDATED`

Message key: `${repo_id}:${pr_number}` — ensures per-PR ordering within Kafka partitions.

A second message is simultaneously sent to `KAFKA_TOPIC_ANALYTICS_EVENTS` with operational metadata.

## OpenTelemetry instrumentation

The `/webhooks/github` handler creates an active span named `webhook.publish` with attributes:

- `webhook.delivery_id`
- `webhook.event_type`
- `webhook.action`
- `webhook.repository_id`
- `webhook.repository_full_name`
- `messaging.destination` (Kafka topic)

## Response codes

| Status | Condition |
|---|---|
| `202 Accepted` | Event successfully validated, deduped, and published to Kafka |
| `200 OK` | Duplicate delivery — already processed within 24h |
| `400 Bad Request` | Missing headers, empty body, or invalid JSON |
| `401 Unauthorized` | Invalid HMAC signature |
| `422 Unprocessable Entity` | Normalization failed (e.g., unsupported event type) |
| `503 Service Unavailable` | Redis or Kafka temporarily unavailable |

## Environment variables

| Variable | Description |
|---|---|
| `WEBHOOK_SERVICE_PORT` | HTTP listen port |
| `WEBHOOK_SERVICE_METRICS_PORT` | Prometheus metrics port |
| `GITHUB_WEBHOOK_SECRET` | HMAC signing secret |
| `KAFKA_BROKERS` | Kafka broker addresses |
| `KAFKA_TOPIC_PR_CREATED` | Target topic for opened PRs |
| `KAFKA_TOPIC_PR_UPDATED` | Target topic for updated PRs |
| `KAFKA_TOPIC_ANALYTICS_EVENTS` | Analytics events topic |
| `REDIS_URL` | Redis URL for idempotency store |
