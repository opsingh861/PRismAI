---
title: ReviewOrchestrator
type: concept
status: active
updated: 2026-04-06
tags: [review, orchestrator, langgraph]
---

## Purpose
Entrypoint and runtime API for multi-agent review execution and completion emission.

## Public API
- `createReviewOrchestratorGraph(options?: ReviewGraphOptions)`
  - Builds compiled LangGraph with nodes: `routeChunks -> [security, performance, codeQuality] -> summarize -> emit`.
- `runReviewOrchestrator(input: ReviewGraphInput, options?: ReviewGraphOptions): Promise<ReviewState>`
  - Executes graph and returns final state snapshot.
- `createReviewEmitNode(dependencies: ReviewEmitNodeDependencies)`
  - Emits `review.completed`, populates review cache, and emits `review.completed` analytics event.

## Options contract (`ReviewGraphOptions`)
- `agents`: override any specialist/summarizer `run` implementation.
- `emitNode`: custom emit side-effect function.
- `emitDependencies`: default emit-node dependencies:
  - `producer.send`
  - `reviewCache.set`
  - `reviewCompletedTopic`
  - `analyticsTopic`
  - optional `messageKey(payload)`
- `now`: injected clock for deterministic timestamps.

## Emit behavior
- Review completion and cache write are executed via `Promise.allSettled`.
- Analytics event is emitted even when completion/cache failed; `outcome` set to `failure`.
- Throws `AggregateError` if any of: publish, cache, analytics fails.

## Observability and metadata
- Analytics metadata includes repository owner/name split, decision, issue count, diffHash, and optional error strings.
- Duration is computed from `requestedAt -> completedAt` when parseable ISO timestamps.

## Runtime bootstrap
- Package root exports agents + graph APIs.
- Direct execution starts standalone metrics server (`serviceName: review_orchestrator`) on configured metrics port.
