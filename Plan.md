---

## Plan: PRismAI AI — Full System Build (Greenfield)

Build a distributed, event-driven code review platform: webhook ingestion → Kafka → diff extraction → multi-agent LLM review (LangGraph) → GitHub PR comments → analytics pipeline → dashboard. Local docker-compose deployment. 47 tasks across 10 phases.

---

### Phase 0: Project Scaffold & Wiki Bootstrap *(no dependencies)*

1. **T0.1 — InfraWorker:** Initialize pnpm monorepo with 9 packages (`shared`, `webhook-service`, `event-bus`, `diff-extractor`, `review-orchestrator`, `vcs-adapter`, `analytics-consumer`, `analytics-api`, `dashboard`). Root `tsconfig.json` (strict), Vitest, ESLint, Prettier, `.env.example` with Zod schema.
2. **T0.2 — DocsWorker:** Bootstrap `wiki/` — `index.md`, `log.md`, 20+ stub pages with frontmatter across `concepts/`, `entities/`, `decisions/`. *(parallel with T0.1)*
3. **T0.3 — InfraWorker:** `docker-compose.yml` for infra deps: Kafka + Zookeeper, Redis 7, TimescaleDB, Kafka UI. Health checks on all. *(parallel with T0.1)*
4. **T0.4 — InfraWorker:** `packages/shared/` — Zod config schema, all core TypeScript interfaces (`WebhookEvent`, `DiffContext`, `ReviewResult`, `AgentOutput`, `AnalyticsEvent`, `PRComment`). *(depends on T0.1)*

### Phase 1: Webhook Ingestion Layer *(depends on Phase 0)*

5. **T1.1 — CodeWorker:** Fastify service — `POST /webhooks/github` with HMAC-SHA256 validation, event normalization for `push` and `pull_request` events.
6. **T1.2 — CodeWorker:** Redis idempotency — dedup on `X-GitHub-Delivery` with 24h TTL. *(depends on T1.1)*
7. **T1.3 — CodeWorker:** Kafka producer — publish normalized events to `pr.created`/`pr.updated`. OTel span + analytics event emission. *(depends on T1.2)*
8. **T1.4 — TestWorker:** Unit tests (HMAC, normalizer, dedup) + integration test (webhook→Kafka). ≥80% coverage. *(after T1.3)*
9. **T1.5 — InfraWorker:** Dockerfile + docker-compose entry. *(parallel with T1.4)*

### Phase 2: Event Bus & Kafka Topology *(depends on Phase 0, parallel with Phase 1)*

10. **T2.1 — InfraWorker:** Topic provisioning script — 5 topics with partition counts, keyed by `repo_id`.
11. **T2.2 — CodeWorker:** `packages/event-bus/` — typed producer/consumer wrapper around kafkajs. *(parallel with T2.1)*
12. **T2.3 — DocsWorker:** Wiki: `KafkaTopology.md` + `ADR-001-event-bus-choice.md`. *(after T2.1+T2.2)*

### Phase 3: Diff Extractor *(depends on Phases 1+2)*

13. **T3.1 — CodeWorker:** Kafka consumer on `pr.created`/`pr.updated`. Octokit diff fetch, unified diff parser into per-file hunks.
14. **T3.2 — CodeWorker:** Token-budget-aware chunking via `js-tiktoken`. Configurable `MAX_TOKENS_PER_CHUNK` (default 4000). *(depends on T3.1)*
15. **T3.3 — CodeWorker:** Publish `review.requested` to Kafka with `DiffContext[]` + SHA-256 diff hash. Emit analytics event. *(depends on T3.2)*
16. **T3.4 — TestWorker:** Tests for parser edge cases (binary, renames, empty, huge) + chunker + integration. *(after T3.3)*
17. **T3.5 — InfraWorker:** Dockerfile + docker-compose. *(parallel with T3.4)*

### Phase 4: Intelligent Caching Layer *(depends on Phase 3)*

18. **T4.1 — CodeWorker:** Redis content-addressable cache — `review:cache:{diff_hash}`, 7d TTL. `get`/`set`/`invalidate` methods.
19. **T4.2 — CodeWorker:** Cache check in diff-extractor before publishing `review.requested`. On hit, skip to `review.completed`. *(depends on T4.1)*
20. **T4.3 — CodeWorker:** Force-push handling — invalidate cache on `forced: true`. *(depends on T4.2)*
21. **T4.4 — TestWorker:** Cache hit/miss/invalidate/TTL tests. *(after T4.3)*
22. **T4.5 — DocsWorker:** Wiki: `intelligent-caching.md` + `ADR-002`. *(parallel with T4.4)*

### Phase 5: Multi-Agent Review Orchestrator *(depends on Phases 3+4)*

23. **T5.1 — CodeWorker:** LangGraph `StateGraph` — `routeChunks` → parallel fan-out to 3 agents → `summarize` → `emit`. `ReviewState` interface.
24. **T5.2 — CodeWorker:** Configurable LLM client in shared — OpenAI/Ollama/vLLM via env vars. Retry with exponential backoff. Token tracking. *(parallel with T5.1)*
25. **T5.3 — CodeWorker:** `CodeQualityAgent` — naming, complexity, DRY, anti-patterns, dead code. *(depends on T5.2, parallel with T5.4+T5.5)*
26. **T5.4 — CodeWorker:** `SecurityAgent` — OWASP Top 10, secret scanning, injection, CVE hints. *(depends on T5.2, parallel with T5.3+T5.5)*
27. **T5.5 — CodeWorker:** `PerformanceAgent` — N+1, memory leaks, O(n²), missing pagination. *(depends on T5.2, parallel with T5.3+T5.4)*
28. **T5.6 — CodeWorker:** `SummarizerAgent` — dedup, rank, produce `ReviewResult` + Markdown summary. *(depends on T5.3+T5.4+T5.5)*
29. **T5.7 — CodeWorker:** Graph emit node — publish `review.completed`, populate cache, emit analytics. *(depends on T5.1+T5.6)*
30. **T5.8 — TestWorker:** Agent unit tests (mock LLM), graph integration test, timeout test. ≥80% coverage. *(after T5.7)*
31. **T5.9 — InfraWorker:** Dockerfile + docker-compose. *(parallel with T5.8)*
32. **T5.10 — DocsWorker:** Wiki: `multi-agent-review-dag.md`, 4 agent pages, `ReviewOrchestrator.md`. *(after T5.7)*

### Phase 6: VCS Integration — GitHub Adapter *(depends on Phase 5)*

33. **T6.1 — CodeWorker:** `VCSAdapter` interface — `postInlineComment()`, `postSummaryComment()`, `updateCheckStatus()`.
34. **T6.2 — CodeWorker:** `GitHubAdapter` via Octokit — inline comments, summary comments, check runs, rate-limit handling. *(depends on T6.1)*
35. **T6.3 — CodeWorker:** Kafka consumer on `review.completed` — post comments, update check status, emit analytics. *(depends on T6.2)*
36. **T6.4 — TestWorker:** Unit + integration tests. *(after T6.3)*
37. **T6.5 — InfraWorker:** Dockerfile + docker-compose. *(parallel with T6.4)*
38. **T6.6 — DocsWorker:** Wiki: `VCSAdapterService.md`. *(parallel with T6.4)*

### Phase 7: Observability & Analytics Layer *(can start parallel with Phase 5)*

39. **T7.1 — InfraWorker:** TimescaleDB schema — `review_events` hypertable, `repo_stats` continuous aggregate, migrations.
40. **T7.2 — CodeWorker:** `packages/analytics-consumer/` — Kafka consumer → batch-insert TimescaleDB + Redis counters (INCR, ZADD, PFADD). *(depends on T7.1+T2.1)*
41. **T7.3 — CodeWorker:** `packages/analytics-api/` — Fastify REST: `/api/analytics/summary`, `/volume`, `/issues`, `/latency`, `/repos/top`, `/cache-hit-rate`. *(depends on T7.1)*
42. **T7.4 — CodeWorker:** Prometheus `/metrics` on every service via `prom-client`. *(after Phase 0)*
43. **T7.5 — CodeWorker:** OpenTelemetry SDK in shared — auto-instrument HTTP, Kafka, Redis, PG. OTLP export configurable. *(after Phase 0)*
44. **T7.6 — TestWorker:** Analytics consumer + API tests. *(after T7.2+T7.3)*
45. **T7.7 — InfraWorker:** Dockerfiles + Grafana/Prometheus in docker-compose. *(after T7.2+T7.3)*
46. **T7.8 — DocsWorker:** Wiki: `observability-schema.md`, `AnalyticsConsumer.md`, `DatabaseSchema.md`, `ADR-003`. *(last in phase)*

### Phase 8: Analytics Dashboard *(depends on Phase 7)*

47. **T8.1 — CodeWorker:** React + Vite + TypeScript dashboard. Pages: Overview (big numbers), Trends (line charts), Issues (bar chart), Performance (latency histogram), Repos (leaderboard).
48. **T8.2 — CodeWorker:** Auto-refresh (30s polling), date range picker, loading/error states. *(depends on T8.1)*
49. **T8.3 — InfraWorker:** Dockerfile (nginx), docker-compose entry, `/api` proxy. *(after T8.2)*
50. **T8.4 — TestWorker:** Component tests (React Testing Library). *(after T8.2)*

### Phase 9: End-to-End Integration & Hardening *(depends on all above)*

51. **T9.1 — TestWorker:** Full E2E test: simulated webhook → review comments on mock GitHub → analytics in TimescaleDB → dashboard shows metrics. Target <60s.
52. **T9.2 — CodeWorker:** Graceful shutdown (drain consumers, close pools, flush OTel). Health checks (`GET /health`) on all services. *(can start after Phase 6)*
53. **T9.3 — CodeWorker:** Structured JSON logging (pino) across all services. Correlation ID via Kafka headers + OTel trace context. *(can start after Phase 6)*
54. **T9.4 — InfraWorker:** Final docker-compose polish — `depends_on` health checks, resource limits, restart policies. `Makefile`: `up`, `down`, `test`, `logs`. *(after T9.2)*
55. **T9.5 — DocsWorker:** Root `README.md` (Mermaid architecture diagram, quickstart, env vars, API table). Final wiki lint + log entry. *(last task)*

---

### Relevant Files (to be created)

- `packages/shared/src/types/` — all core interfaces (referenced by every other package)
- `packages/shared/src/config/env.ts` — Zod-validated env config
- `packages/shared/src/llm/client.ts` — configurable LLM client
- `packages/shared/src/cache/review-cache.ts` — Redis cache module
- `packages/shared/src/observability/tracing.ts` — OTel init
- `packages/webhook-service/src/routes/github.ts` — webhook endpoint
- `packages/review-orchestrator/src/graph/review-graph.ts` — LangGraph DAG
- `packages/review-orchestrator/src/agents/*.ts` — 4 review agents
- `packages/vcs-adapter/src/adapters/github.ts` — GitHub comment poster
- `packages/analytics-consumer/src/consumer.ts` — Kafka→TimescaleDB+Redis
- `packages/analytics-api/src/routes/*.ts` — REST analytics endpoints
- `packages/dashboard/src/pages/*.tsx` — dashboard views
- `docker-compose.yml` — full local stack
- `wiki/` — entire Karpathy wiki

### Verification

1. `pnpm build` — all packages compile with zero errors (strict mode)
2. `pnpm test` — all tests pass, ≥80% coverage per package
3. `docker-compose up` — entire stack starts, all health checks pass
4. Simulate webhook via `curl` → verify PR comment posted within 30s
5. Check `/api/analytics/summary` returns non-zero counters after a review cycle
6. Check `/metrics` on each service returns valid Prometheus format
7. Dashboard at `localhost:3000` renders with live data
8. `wiki/index.md` lists all pages, no orphans, `log.md` has all session entries

### Decisions

- Monorepo with pnpm workspaces (not Turborepo — keep simple for now)
- LangGraph for orchestration (locked per tech table)
- Configurable LLM — env var switches provider, no code changes needed
- GitHub-only Phase 1 — adapter pattern future-proofs for GitLab/Bitbucket
- TimescaleDB over ClickHouse — simpler ops for local docker-compose, native Postgres compatibility
- Chart.js (or Recharts) for dashboard — lightweight, no heavy BI dependencies

### Critical Path

```
Phase 0 ──→ Phase 1 ─┬──→ Phase 3 ──→ Phase 4 ──→ Phase 5 ──→ Phase 6 ──→ Phase 9
            Phase 2 ─┘                    │
            Phase 7 (starts early) ◄──────┘──→ Phase 8 ──→ Phase 9
```

**Total: 55 tasks, 10 phases, 4 agent types (CodeWorker, InfraWorker, TestWorker, DocsWorker)**

