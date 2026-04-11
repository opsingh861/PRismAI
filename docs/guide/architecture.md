# Architecture

PRismAI is a **distributed, event-driven microservices system**. Seven application services communicate exclusively through Apache Kafka topics — no service calls another directly.

## System diagram

```mermaid
flowchart LR
  GH[GitHub Webhook] --> WS[webhook-service\n:3001]
  WS -->|pr.created\npr.updated| K[(Apache Kafka)]
  K --> DE[diff-extractor]
  DE <--> RC[(Redis\nreview cache)]
  DE -->|review.requested| K
  K --> RO[review-orchestrator\nLangGraph]
  RO -->|review.completed| K
  K --> VA[vcs-adapter]
  VA --> GHAPI[GitHub API\ncomments + check runs]

  WS -->|analytics.events| K
  DE -->|analytics.events| K
  RO -->|analytics.events| K
  VA -->|analytics.events| K

  K --> AC[analytics-consumer]
  AC --> TS[(TimescaleDB)]
  AC --> RC

  TS --> API[analytics-api\n:3004]
  RC --> API
  API --> UI[dashboard\n:3000]

  API -->|/metrics| P[(Prometheus\n:9090)]
  P --> G[(Grafana\n:3005)]
```

## Data flow walkthrough

### 1. Webhook ingestion
A GitHub PR event hits `POST /webhooks/github` on the **webhook-service**. The service:
- Validates the `X-Hub-Signature-256` HMAC header using a constant-time comparison
- Checks Redis for duplicate delivery IDs (24-hour TTL)
- Normalizes the raw GitHub payload into a typed `WebhookEvent`
- Publishes to `pr.created` (opened) or `pr.updated` (synchronize/reopen) Kafka topic
- Simultaneously emits an analytics event to `analytics.events`

### 2. Diff extraction and chunking
The **diff-extractor** consumes from `pr.created` and `pr.updated`. For each event it:
- Fetches the unified diff from `GET /repos/{owner}/{repo}/pulls/{number}` with `mediaType: diff`
- Parses the diff into a structured `DiffContext` (files → hunks → annotated lines)
- Computes a SHA-256 content hash over normalized diff content
- Checks the Redis review cache for that hash
  - **Cache hit** → emits a `review.completed` event directly, skipping orchestration
  - **Cache miss** → chunks the diff into token-budgeted segments and emits `review.requested`

### 3. Multi-agent review
The **review-orchestrator** consumes `review.requested` events. Each event triggers a LangGraph DAG:
- `routeChunks` replicates diff chunks to three specialist agent queues
- `security`, `performance`, `codeQuality` execute in parallel per chunk
- `summarize` merges all findings: deduplicates by fingerprint, ranks by severity/confidence/impact, auto-decides review verdict
- `emit` publishes `review.completed` to Kafka, writes the result to the review cache

### 4. VCS publishing
The **vcs-adapter** consumes `review.completed` events and for each review:
- Posts inline review comments for issues that have a specific line number
- Posts a full markdown summary comment on the PR
- Creates or updates a GitHub Check Run with the correct conclusion (`success`/`failure`/`neutral`)
- Emits analytics events recording comment outcomes and latency

### 5. Analytics pipeline
Every service emits lightweight events to the `analytics.events` Kafka topic. The **analytics-consumer**:
- Batches events (up to 200, flushed every 2 s) into TimescaleDB's `review_events` hypertable
- Updates Redis counters for real-time operational metrics

The **analytics-api** serves the **dashboard** from TimescaleDB continuous aggregates with Redis response caching.

## Kafka topic map

| Topic | Producer(s) | Consumer(s) | Purpose |
|---|---|---|---|
| `pr.created` | webhook-service | diff-extractor | New PR opened |
| `pr.updated` | webhook-service | diff-extractor | PR updated/synchronized |
| `review.requested` | diff-extractor | review-orchestrator | Chunked diff ready for review |
| `review.completed` | review-orchestrator, diff-extractor (cache hit) | vcs-adapter, analytics-consumer | Review result ready |
| `analytics.events` | all services | analytics-consumer | Operational telemetry |

## Package structure

```
packages/
├── shared/           # Zod env validation, LLM client, OTel, Pino logging, review cache, metrics
├── event-bus/        # TypedProducer / TypedConsumer wrappers over KafkaJS
├── webhook-service/  # Fastify HTTP, HMAC validation, idempotency, GitHub normalizer
├── diff-extractor/   # Octokit diff fetch, unified-diff parser, tiktoken chunker
├── review-orchestrator/ # LangGraph DAG + four agents
├── vcs-adapter/      # VCSAdapter interface + GitHub implementation
├── analytics-consumer/  # Kafka → TimescaleDB + Redis counters
├── analytics-api/    # Fastify analytics REST API
└── dashboard/        # React + Chart.js SPA
```

## Infrastructure components

| Component | Version | Role |
|---|---|---|
| Apache Kafka | 3.x | Durable event log with per-repo ordering |
| Redis | 7 | Review cache, deduplication, analytics counters |
| TimescaleDB | PostgreSQL 16 + extension | Time-series analytics storage |
| Prometheus | 2.54 | Metrics scraping |
| Grafana | 11.1 | Metrics dashboards |
| Nginx | latest | Dashboard SPA static serving |

## Observability

Every service emits all three observability signals:

- **Distributed traces** — OpenTelemetry SDK with auto-instrumentation for HTTP, Kafka, Redis, and PostgreSQL; exported to an OTLP collector
- **Metrics** — prom-client default Node.js metrics + custom service labels; scraped by Prometheus on `/metrics` endpoints
- **Structured logs** — Pino JSON with ISO timestamps, `service` label, and OTel trace/span IDs + correlation IDs injected from Kafka headers

Correlation IDs are propagated through Kafka message headers (`x-correlation-id`) and stored in OpenTelemetry baggage, ensuring a single GitHub delivery ID can be traced end-to-end across all services.

## Scaling characteristics

- **Horizontal scaling**: add more consumers per service; Kafka partitions distribute load (messages keyed by `repo_id`)
- **Cache offload**: the review cache eliminates redundant LLM calls for unchanged diffs
- **Backpressure**: Kafka consumer lag is the primary backpressure signal
- **Stateless services**: webhook-service, diff-extractor (beyond in-memory diff hash map), vcs-adapter, and analytics-api are stateless and can be scaled to multiple replicas
