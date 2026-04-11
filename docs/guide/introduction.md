# Introduction

**PRismAI** is a production-grade, event-driven platform that automatically reviews GitHub pull requests using a coordinated pipeline of AI agents.

## What it does

When a pull request is opened or updated in a connected GitHub repository, PRismAI:

1. **Receives** the GitHub webhook and validates its HMAC-SHA256 signature
2. **Fetches** the full unified diff via the GitHub API
3. **Chunks** the diff into token-budgeted segments (default: 4,000 tokens each) using `tiktoken`
4. **Routes** each chunk through three specialist LLM agents in parallel
5. **Aggregates** all findings, deduplicates, ranks by severity and confidence
6. **Posts** inline review comments, a summary comment, and a GitHub Check Run back to the PR
7. **Records** every event in a TimescaleDB analytics store powering a real-time dashboard

## Why it exists

Manual code review is a significant engineering bottleneck. PRismAI automates the mechanical aspects of review — catching security vulnerabilities, performance anti-patterns, and code quality issues — so that human reviewers can focus on design, intent, and business logic.

## Core design principles

| Principle | How it's applied |
|---|---|
| **Event-driven** | All inter-service communication goes through Kafka topics; no service calls another directly |
| **Idempotent by default** | Redis deduplication on webhook delivery ID; DB upserts use `ON CONFLICT DO NOTHING` |
| **Fail open** | Cache misses fall through to full review; LLM errors degrade to `partial` status rather than blocking |
| **Content-addressable caching** | Identical diffs reuse cached reviews regardless of event retries or PR re-opens |
| **Provider-agnostic** | The `VCSAdapter` interface abstracts GitHub-specific API calls; other VCS providers can be added without changing the pipeline |
| **Observable by default** | Every service exports OpenTelemetry traces, Prometheus metrics, and structured logs |

## Repository layout

The project is a **pnpm monorepo** with nine packages under `packages/`:

| Package | Role |
|---|---|
| `webhook-service` | Fastify HTTP server — receives and validates GitHub webhooks |
| `diff-extractor` | Fetches diffs from GitHub API, parses and chunks them |
| `review-orchestrator` | LangGraph multi-agent review DAG |
| `vcs-adapter` | Posts review results back to GitHub |
| `analytics-consumer` | Persists Kafka analytics events to TimescaleDB |
| `analytics-api` | Fastify HTTP API serving dashboard queries |
| `dashboard` | React + Chart.js analytics dashboard |
| `event-bus` | Typed Kafka producer/consumer wrappers |
| `shared` | Config validation, observability helpers, LLM client, review cache |

## Technology highlights

- **LangGraph** — orchestrates the multi-agent review DAG with parallel fan-out
- **Apache Kafka** — durable event bus with per-repository ordering
- **Redis** — review cache, webhook idempotency deduplication, analytics counters
- **TimescaleDB** — time-series analytics with hypertables and continuous aggregates
- **OpenTelemetry** — distributed traces across HTTP, Kafka, Redis, and PostgreSQL
- **Multi-provider LLM** — OpenAI, Ollama, or vLLM, switchable at runtime

## Next steps

- [Getting Started →](/guide/getting-started) — run the full stack locally in minutes
- [Architecture →](/guide/architecture) — understand how the services fit together
- [AI Agents →](/agents/) — dive into the LangGraph review DAG
