# Kafka Event Bus

PRismAI uses Apache Kafka as the sole communication channel between services. No service calls another service's HTTP API directly.

## Why Kafka?

See [ADR-001 Event Bus Choice](/decisions/adr-001-event-bus) for the full decision rationale. In summary:

- **Durable log**: events can be replayed for debugging or backfill
- **Per-repo ordering**: messages keyed by `repo_id` land on the same partition, ensuring correct event sequencing per repository
- **Independent scaling**: each consumer service scales independently based on partition count
- **At-least-once delivery**: combined with idempotent consumers, this provides reliable exactly-once business semantics

## Topic map

| Topic | Default name | Producers | Consumers | Purpose |
|---|---|---|---|---|
| `KAFKA_TOPIC_PR_CREATED` | `pr.created` | webhook-service | diff-extractor | New PR opened |
| `KAFKA_TOPIC_PR_UPDATED` | `pr.updated` | webhook-service | diff-extractor | PR synchronized/reopened |
| `KAFKA_TOPIC_REVIEW_REQUESTED` | `review.requested` | diff-extractor | review-orchestrator | Chunked diff ready |
| `KAFKA_TOPIC_REVIEW_COMPLETED` | `review.completed` | review-orchestrator, diff-extractor | vcs-adapter | Review result ready |
| `KAFKA_TOPIC_ANALYTICS_EVENTS` | `analytics.events` | all services | analytics-consumer | Operational telemetry |

## Message keying

All messages are keyed by the stringified `repo_id` (numeric GitHub repository ID). This guarantees that events for the same repository always land on the same Kafka partition, preserving ordering within a repository while allowing cross-repository parallelism.

```
key = String(repo_id)
```

::: warning
Never publish with a null key. Null-keyed messages are round-robined across partitions and lose ordering guarantees.
:::

## Typed event bus (`@prismai/event-bus`)

The `event-bus` package wraps KafkaJS with typed producer/consumer classes that provide compile-time topic and payload safety:

```ts
// TypedProducer — enforces payload type per topic at compile time
const producer = new TypedProducer<{ 'pr.created': WebhookEvent }>(kafka.producer());
await producer.send({ topic: 'pr.created', key: repoId, message: webhookEvent });

// TypedConsumer — enforces handler payload type per topic
const consumer = new TypedConsumer<{ 'pr.created': WebhookEvent }>(kafka.consumer({ groupId }));
await consumer.subscribe('pr.created');
await consumer.run({
  handlers: {
    'pr.created': ({ message }) => handleWebhookEvent(message)
  }
});
```

## Correlation ID propagation

Every message carries a `x-correlation-id` header (set to the originating webhook's `deliveryId`). This header is:

1. Injected into Kafka message headers by `TypedProducer`
2. Extracted from headers by `TypedConsumer` and stored in OpenTelemetry baggage
3. Available in every log call via `getActiveLogContext()`

This allows a single GitHub delivery to be traced end-to-end across all services in distributed tracing tools.

## Consumer groups

Each service registers its own consumer group with a unique suffix:

| Service | Consumer group |
|---|---|
| diff-extractor | `{KAFKA_GROUP_ID}-diff-extractor` |
| review-orchestrator | `{KAFKA_GROUP_ID}-review-orchestrator` |
| vcs-adapter | `{KAFKA_GROUP_ID}-vcs-adapter` |
| analytics-consumer | `{KAFKA_GROUP_ID}-analytics-consumer` |

## Failure semantics

- **At-least-once delivery**: Kafka may redeliver messages after consumer rebalances
- **Idempotency is mandatory**: all consumers guard against duplicate processing (e.g., Redis dedup in webhook-service, `ON CONFLICT DO NOTHING` in analytics-consumer, diff hash tracking in diff-extractor)
- **Poison messages**: invalid schema failures are logged and skipped; no dead-letter queue is currently configured (see ADR-001 follow-ups)
- **Transient failures**: consumers retry on transient processing errors before committing offsets

## Provisioning topics

Topics must be created before starting the services:

```powershell
# Windows
.\scripts\provision-kafka-topics.ps1
```

```bash
# Manual creation (Linux/macOS)
for TOPIC in pr.created pr.updated review.requested review.completed analytics.events; do
  docker exec prismai-kafka kafka-topics.sh \
    --bootstrap-server localhost:9092 \
    --create --if-not-exists \
    --topic $TOPIC \
    --partitions 4 \
    --replication-factor 1
done
```

## Monitoring

Consumer lag per group and topic is the primary backpressure signal. The Kafka UI container (port `8080`) provides a web interface for topic inspection, consumer group lag, and message browsing.
