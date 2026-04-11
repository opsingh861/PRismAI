# Configuration Reference

All services share a single environment variable schema validated at startup by Zod (`packages/shared/src/config/env.ts`). Undefined required fields cause a startup failure with a clear validation error.

## Quick reference

Copy `.env.example` to `.env` and fill in the values marked **required**.

## Server ports

| Variable | Default | Notes |
|---|---|---|
| `WEBHOOK_SERVICE_PORT` | `3001` | Webhook service HTTP port |
| `WEBHOOK_SERVICE_METRICS_PORT` | `9101` | Prometheus metrics port |
| `DIFF_EXTRACTOR_PORT` | `3002` | Diff extractor internal port |
| `DIFF_EXTRACTOR_METRICS_PORT` | `9102` | Prometheus metrics port |
| `REVIEW_ORCHESTRATOR_PORT` | `3003` | Orchestrator internal port |
| `REVIEW_ORCHESTRATOR_METRICS_PORT` | `9103` | Prometheus metrics port |
| `ANALYTICS_API_PORT` | `3004` | Analytics API HTTP port |
| `ANALYTICS_CONSUMER_METRICS_PORT` | `9104` | Prometheus metrics port |
| `DASHBOARD_PORT` | `3000` | Dashboard Nginx port |
| `VCS_ADAPTER_METRICS_PORT` | `9106` | Prometheus metrics port |

## Runtime

| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | `development` | Set to `production` in deployed environments |
| `LOG_LEVEL` | `info` | `trace`, `debug`, `info`, `warn`, `error`, `fatal` |

## Kafka

| Variable | Default | Notes |
|---|---|---|
| `KAFKA_BROKERS` | `localhost:9092` | Comma-separated broker list. Use `kafka:29092` inside Docker Compose |
| `KAFKA_CLIENT_ID` | `prismai` | Base client ID; each service appends its name |
| `KAFKA_GROUP_ID` | `prismai-group` | Base consumer group ID; each service appends its name |
| `KAFKA_TOPIC_PR_CREATED` | `pr.created` | Webhook events for new PRs |
| `KAFKA_TOPIC_PR_UPDATED` | `pr.updated` | Webhook events for PR updates |
| `KAFKA_TOPIC_REVIEW_REQUESTED` | `review.requested` | Chunked diffs awaiting review |
| `KAFKA_TOPIC_REVIEW_COMPLETED` | `review.completed` | Finished review results |
| `KAFKA_TOPIC_ANALYTICS_EVENTS` | `analytics.events` | Operational analytics events |

## Redis

| Variable | Default | Notes |
|---|---|---|
| `REDIS_URL` | `redis://localhost:6379` | Use `redis://redis:6379` inside Docker Compose |
| `CACHE_TTL_SECONDS` | `604800` | Review cache TTL (7 days) |

## Database

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/prismai` | TimescaleDB connection string |
| `TIMESCALE_SSL` | `false` | Set `true` in production to enable TLS |

## GitHub

| Variable | Default | Required | Notes |
|---|---|---|---|
| `GITHUB_WEBHOOK_SECRET` | `replace-me` | ✅ | HMAC-SHA256 secret for webhook signature validation |
| `GITHUB_APP_ID` | `0` | ✅ | Numeric GitHub App ID |
| `GITHUB_APP_PRIVATE_KEY` | `replace-me` | ✅ | RSA private key; escape newlines as `\n` in `.env` |
| `GITHUB_INSTALLATION_ID` | `0` | ✅ | Numeric installation ID for the target repositories |

## LLM provider

| Variable | Default | Notes |
|---|---|---|
| `LLM_PROVIDER` | `openai` | `openai`, `ollama`, or `vllm` |
| `OPENAI_API_KEY` | `replace-me` | Required when `LLM_PROVIDER=openai` |
| `OPENAI_MODEL` | `gpt-4o-mini` | Any chat-completion model name |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Use `http://ollama:11434` inside Docker Compose |
| `VLLM_BASE_URL` | `http://localhost:8000` | Use `http://vllm:8000` inside Docker Compose |
| `MAX_TOKENS_PER_CHUNK` | `4000` | Token budget per diff chunk (must be a positive integer) |

::: tip Choosing a model
`gpt-4o-mini` offers the best cost/quality balance for code review. For self-hosted inference, `llama3.1:8b` via Ollama or `Meta-Llama-3.1-8B-Instruct` via vLLM are solid defaults.
:::

## Observability

| Variable | Default | Notes |
|---|---|---|
| `OTEL_SERVICE_NAME` | `prismai` | Service name in trace spans |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://localhost:4318` | OTLP HTTP endpoint; service appends `/v1/traces` automatically |
| `OTEL_ENABLED` | `true` | Set `false` to disable tracing |

## Analytics API

| Variable | Default | Notes |
|---|---|---|
| `CACHE_TTL_SECONDS` | `604800` | Shared cache TTL environment variable; the Analytics API reuses this value for Redis response caching but caps the effective TTL at `60` seconds |

## Docker Compose defaults

When running with `docker compose up`, the in-compose service DNS names override local defaults. You do **not** need to change these if you keep the defaults in `.env.example`:

| Variable | Docker Compose value |
|---|---|
| `KAFKA_BROKERS` | `kafka:29092` |
| `REDIS_URL` | `redis://redis:6379` |
| `DATABASE_URL` | `postgresql://prismai:prismai@timescaledb:5432/prismai` |
| `OLLAMA_BASE_URL` | `http://ollama:11434` |
| `VLLM_BASE_URL` | `http://vllm:8000` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://otel-collector:4318` |
