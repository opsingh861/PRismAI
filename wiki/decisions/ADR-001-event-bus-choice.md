---
title: ADR-001 Event Bus Choice
type: decision
status: accepted
updated: 2026-04-06
tags: [adr, kafka, event-bus]
---

## Context
PRismAI is a distributed pipeline where webhook ingestion, diff extraction, review orchestration, VCS publishing, and analytics must run as independently scalable services. We need:
- durable event delivery between services,
- per-repository ordering guarantees,
- horizontal throughput scaling,
- good local-dev operability in docker-compose,
- language-agnostic producer/consumer support for Node.js services.

## Options Considered
1. **Kafka (KRaft/Zookeeper-backed in local compose)**
   - Pros: partitioned log, replayable offsets, strong ecosystem, ordering by key, high throughput.
   - Cons: operational complexity vs lightweight brokers.
2. **Redis Streams**
   - Pros: simple ops, already present for caching/idempotency.
   - Cons: weaker long-term event-log ergonomics for multi-consumer replay at this scale.
3. **RabbitMQ**
   - Pros: mature broker and routing flexibility.
   - Cons: queue-centric model is less natural for replayable event-log workflows.
4. **Cloud-managed bus only (e.g., SNS/SQS, Pub/Sub)**
   - Pros: reduced broker management in production.
   - Cons: local parity and portability friction for this phase.

## Decision
Use **Kafka** as the primary event bus for PRismAI.

Implementation guardrails:
- Key events by `repo_id` for per-repo ordering.
- Separate topics by lifecycle stage (`pr.created`, `pr.updated`, `review.requested`, `review.completed`, `analytics.events`).
- Use typed wrappers (`packages/event-bus`) for shared producer/consumer behavior.
- Operate under at-least-once semantics with idempotent consumers.

## Consequences
### Positive
- Clear decoupling across services and deployment units.
- Replay/backfill capabilities using retained topic history.
- Predictable partition-based scaling and workload isolation by repository.
- Strong observability opportunities via offsets, lag, and broker metrics.

### Negative
- Additional operational burden (topic management, partition planning, lag monitoring).
- Requires robust schema governance and poison-message strategy.
- Rebalancing and retries can cause duplicate delivery; every consumer must be idempotent.

### Follow-Up
- Define dead-letter topic conventions and retention policies.
- Document partition counts and replication strategy per environment.
- Add contract validation/versioning for shared event payloads.

