# PRismAI

PRismAI is an event-driven pull request review platform. It ingests GitHub PR webhooks, extracts/chunks diffs, runs multi-agent review orchestration, publishes review feedback back to GitHub, and serves analytics for the dashboard.

## Architecture (docker-compose topology)

```mermaid
flowchart LR
  GH[GitHub Webhook] --> WS[webhook-service :3001]
  WS --> K[(Kafka)]
  K --> DE[diff-extractor]
  DE --> RC[(Redis review cache)]
  DE --> K
  K --> RO[review-orchestrator]
  RO --> K
  K --> VA[vcs-adapter]
  VA --> GHAPI[GitHub API]
  WS --> KAE[analytics.events]
  DE --> KAE
  RO --> KAE
  VA --> KAE
  K --> AC[analytics-consumer]
  AC --> TS[(TimescaleDB)]
  AC --> RC
  TS --> API[analytics-api :3004]
  RC --> API
  API --> UI[dashboard :3000]
  API --> P[(Prometheus :9090)]
  RO --> P
  VA --> P
  P --> G[(Grafana :3005)]
```

## Quickstart (local dev with Docker)

1. Install dependencies:
   - `pnpm install`
2. Create env file:
   - `Copy-Item .env.example .env`
3. Set required secrets in `.env`:
   - `GITHUB_WEBHOOK_SECRET`, `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_INSTALLATION_ID`
   - `OPENAI_API_KEY` (when `LLM_PROVIDER=openai`)
4. For `docker compose` topology, keep container-network defaults (or unset these vars): `KAFKA_BROKERS`, `REDIS_URL`, `DATABASE_URL`.
5. Start stack:
   - `docker compose up -d --build`
6. Provision Kafka topics:
   - `.\scripts\provision-kafka-topics.ps1`
7. Open:
   - Dashboard: `http://localhost:3000`
   - Analytics API health: `http://localhost:3004/health`
   - Webhook health: `http://localhost:3001/health`

## Environment variables

| Variable | Default | Notes |
| --- | --- | --- |
| `NODE_ENV` | `development` | Runtime mode |
| `LOG_LEVEL` | `info` | Service logging level |
| `WEBHOOK_SERVICE_PORT` | `3001` | Webhook service HTTP port |
| `ANALYTICS_API_PORT` | `3004` | Analytics API HTTP port |
| `DASHBOARD_PORT` | `3000` | Dashboard UI port |
| `KAFKA_BROKERS` | `kafka:29092` (compose) | Use container DNS in compose |
| `REDIS_URL` | `redis://redis:6379` (compose) | Review cache + analytics counters |
| `DATABASE_URL` | `postgresql://prismai:prismai@timescaledb:5432/prismai` (compose) | TimescaleDB connection |
| `CACHE_TTL_SECONDS` | `604800` | Review cache retention |
| `GITHUB_WEBHOOK_SECRET` | `replace-me` | Required for webhook signature validation |
| `GITHUB_APP_ID` | `0` | GitHub App auth |
| `GITHUB_APP_PRIVATE_KEY` | `replace-me` | Multi-line key (escape newlines if needed) |
| `GITHUB_INSTALLATION_ID` | `0` | GitHub App installation |
| `LLM_PROVIDER` | `openai` | `openai`, `ollama`, or `vllm` |
| `OPENAI_API_KEY` | `replace-me` | Required when provider is `openai` |
| `OPENAI_MODEL` | `gpt-4o-mini` | OpenAI model name |
| `OLLAMA_BASE_URL` | `http://ollama:11434` (compose) | Ollama endpoint |
| `VLLM_BASE_URL` | `http://vllm:8000` (compose) | vLLM endpoint |
| `MAX_TOKENS_PER_CHUNK` | `4000` | Diff chunk budget |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://otel-collector:4318` | OTel export target |

## HTTP API surface

| Service | Method | Path | Purpose |
| --- | --- | --- | --- |
| webhook-service | `POST` | `/webhooks/github` | Validate, dedupe, normalize, publish PR events |
| webhook-service | `GET` | `/health` | Liveness check |
| webhook-service | `GET` | `/metrics` | Prometheus metrics |
| analytics-api | `GET` | `/api/analytics/summary` | Aggregate totals + cache hit rate |
| analytics-api | `GET` | `/api/analytics/volume` | Time-series event volume |
| analytics-api | `GET` | `/api/analytics/issues` | Time-series issues found |
| analytics-api | `GET` | `/api/analytics/latency` | Time-series latency stats |
| analytics-api | `GET` | `/api/analytics/repos/top` | Top repos by volume/issues/latency |
| analytics-api | `GET` | `/api/analytics/cache-hit-rate` | Time-series cache performance |
| analytics-api | `GET` | `/health` | Liveness check |
| analytics-api | `GET` | `/metrics` | Prometheus metrics |

Most analytics endpoints support query filters: `start`, `end`, `bucket` (`hour`/`day`), `repoId`, `repoOwner`, `repoName`.
