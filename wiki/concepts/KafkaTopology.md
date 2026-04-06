---
title: Kafka Topology
type: concept
status: draft
updated: 2026-04-06
tags: [kafka, event-bus, topology]
---

## Summary
PRismAI uses Kafka as the event bus between webhook intake, diff extraction, review orchestration, VCS publishing, and analytics.

## Topics
- `pr.created`: normalized pull request open events from webhook-service.
- `pr.updated`: synchronized updates (push/synchronize/reopen) for existing pull requests.
- `review.requested`: diff-extractor output with chunked `DiffContext[]` for multi-agent review.
- `review.completed`: aggregated review results for publishing to GitHub and analytics fan-out.
- `analytics.events`: lightweight operational events for counters, latency, and dashboards.

## Partitioning and Keying
- Message key: `repo_id` (stringified numeric repository ID).
- Partitioning goal: preserve per-repo ordering while allowing parallelism across repos.
- Expected behavior:
  - Events from the same repository map to the same partition.
  - Different repositories distribute across partitions for horizontal scaling.
  - Consumers can process many repositories concurrently without reordering inside one repository stream.

## Producer Responsibilities
- Set topic explicitly by workflow stage.
- Always set key to `repo_id`; never publish null keys.
- Include event metadata headers (trace/correlation IDs) for observability.
- Use idempotent producer settings and retry transient broker/network failures.
- Validate payload contracts before publish to avoid poison messages.

## Consumer Responsibilities
- Subscribe by domain ownership:
  - diff-extractor consumes `pr.created` and `pr.updated`.
  - review-orchestrator consumes `review.requested`.
  - vcs-adapter consumes `review.completed`.
  - analytics-consumer consumes `analytics.events` (and optionally completion signals).
- Commit offsets only after successful processing and required downstream publish.
- Route permanent schema failures to dead-letter handling policy once implemented.
- Preserve idempotency by guarding side effects with event IDs/dedup keys.

## Failure and Retry Expectations
- Retry model:
  - Producer retries for transient errors with bounded exponential backoff.
  - Consumer retries for transient processing failures before offset commit.
- Non-retriable failures:
  - Invalid schema or missing required fields should be treated as poison messages.
  - Poison messages should be logged with enough context and isolated (DLQ pattern) to protect stream health.
- Operational expectations:
  - At-least-once delivery semantics are acceptable; services must be idempotent.
  - Consumer lag is the primary backpressure signal; alerts should trigger before SLA breach.
  - Rebalance events may cause duplicate processing; idempotency is mandatory.

## Consumer Groups
- One consumer group per service role:
  - `diff-extractor`
  - `review-orchestrator`
  - `vcs-adapter`
  - `analytics-consumer`
- Horizontal scaling increases partition parallelism up to partition count limits.

