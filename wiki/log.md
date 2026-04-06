# PRismAI Wiki Log

## 2026-04-06 — Root Docs Finalization (t9-5)
- Added root `README.md` with current docker-compose-aligned architecture diagram, local quickstart, environment variable reference, and API surface table for onboarding.
- Performed final wiki lint pass (link/index consistency check): verified `wiki/index.md` links cover all current concept/entity/decision pages and no obvious orphan pages remain.
- Confirmed `wiki/index.md` + `wiki/log.md` consistency for this final docs task.

## 2026-04-06 — VCS Adapter Service Docs (t6-6)
- Added `concepts/VCSAdapterService.md` covering the `VCSAdapter` interface contract, GitHub adapter request mapping, `review.completed` consumer flow, analytics fan-out, and extension points for additional VCS providers.
- Documented implemented data flow and failure/retry behavior, including partial side-effect handling (`Promise.allSettled` + `AggregateError`) and GitHub rate-limit retry strategy.
- Updated `index.md` concepts links for discoverability.

## 2026-04-06 — Multi-Agent Review DAG Docs (t5-10)
- Added `concepts/multi-agent-review-dag.md` with implemented LangGraph DAG topology, fan-out/fan-in flow, and state/emit contracts.
- Added specialist and summarizer pages:
  - `concepts/CodeQualityAgent.md`
  - `concepts/SecurityAgent.md`
  - `concepts/PerformanceAgent.md`
  - `concepts/SummarizerAgent.md`
- Added `concepts/ReviewOrchestrator.md` documenting public APIs, options, emit behavior, and metrics bootstrap.
- Updated `index.md` concept links for discoverability.

## 2026-04-06 — Intelligent Caching Docs & ADR-002 (t4-5)
- Added `concepts/intelligent-caching.md` documenting cache keying (`review:cache:{diff_hash}`), 7-day TTL policy, hit/miss control flow, force-push invalidation behavior, and operational considerations.
- Replaced stub ADR with `decisions/adr-002-intelligent-caching.md` including context, options considered, decision, and consequences for content-addressable Redis caching.
- Updated `index.md` links for the new concept and ADR-002 target to keep wiki navigation coherent.

## 2026-04-06 — Observability & Analytics Docs (t7-8)
- Added `concepts/observability-schema.md` documenting current observability signal model across Prometheus, Timescale analytics, Redis counters, and OTel trace wiring status.
- Added `concepts/AnalyticsConsumer.md` describing Kafka subscription, payload normalization, batching/flush behavior, Timescale writes, and Redis metric keys.
- Added `concepts/DatabaseSchema.md` covering `review_events` hypertable, `repo_stats` continuous aggregate, indexes, and analytics API query mapping.
- Added `decisions/ADR-003.md` as accepted decision for analytics storage on TimescaleDB and linked implementation consequences.
- Updated `index.md` for complete navigation to new concept and decision pages.

## 2026-04-06 — Event Bus Topology & ADR (t2-3)
- Added `concepts/KafkaTopology.md` with topic map, `repo_id` keying/partitioning strategy, producer and consumer responsibilities, and failure/retry expectations.
- Added `decisions/ADR-001-event-bus-choice.md` documenting event bus context, options considered, decision, and consequences.
- Updated `index.md` to link new concept and decision pages.

## 2026-04-06 — Bootstrap (t0-2)
- Initialized `wiki/` with concepts, entities, and decisions sections.
- Added structured stubs with frontmatter for architecture documentation.
- Added `index.md` linking all pages to establish navigation baseline.

