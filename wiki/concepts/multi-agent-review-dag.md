---
title: Multi-Agent Review DAG
type: concept
status: active
updated: 2026-04-06
tags: [review, orchestration, dag, langgraph]
---

## Summary
The review orchestrator runs a LangGraph DAG that fans out each diff chunk to three specialist agents (security, performance, code quality), merges their outputs in a summarizer, then emits review-completion side effects.

## Flow
```mermaid
flowchart TD
  A[START] --> B[routeChunks]
  B --> C[security]
  B --> D[performance]
  B --> E[codeQuality]
  C --> F[summarize]
  D --> F
  E --> F
  F --> G[emit]
  G --> H[END]
```

### Runtime behavior
- `routeChunks` replicates every `DiffContext` chunk to all three specialist queues.
- `security`, `performance`, and `codeQuality` execute in parallel branches.
- Each branch processes all assigned chunks concurrently, then sorts outputs by `chunkIndex`.
- `summarize` receives the union of all specialist `AgentOutput`s and produces canonical `ReviewResult` + markdown.
- `emit` builds `ReviewEmitPayload`, optionally publishes `review.completed`, writes cache, then publishes analytics.

## Input contract (`ReviewGraphInput`)
- `reviewId`, `eventId`: stable IDs for traceability.
- `repositoryFullName`, `pullRequestNumber`: review target.
- `baseSha`, `headSha`, `diffHash`: revision and cache identity.
- `diffContexts: DiffContext[]`: chunked diff payloads.
- `requestedAt`: request timestamp (ISO8601) used for duration analytics.

## Output contract (`ReviewState`)
- `chunkRouting`: per-agent routed chunks.
- `securityOutputs`, `performanceOutputs`, `codeQualityOutputs`: chunk-indexed specialist outputs.
- `summaryOutput`: `AgentOutput<SummarizerAgentPayload>`.
- `emitPayload`: assembled `ReviewEmitPayload` after summarize.
- `warnings`: accumulated warnings from agents and emit stage.

## Side-effect contract (`ReviewEmitPayload`)
- Includes identifiers + timing + `reviewResult` + `markdownSummary`.
- Includes normalized `findings` from summarizer ranking.
- Includes raw per-chunk agent outputs for auditability.

## Failure semantics
- Agent failures are represented in each `AgentOutput.status`; summarizer can still run and mark partial.
- If no emit publisher/cache dependencies are configured, orchestration succeeds with warning: `emit: no publisher configured.`
- Emit dependency failures are aggregated and thrown (`AggregateError`) after attempting analytics emission.
