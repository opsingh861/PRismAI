---
title: SummarizerAgent
type: concept
status: active
updated: 2026-04-06
tags: [review, agent, summarization]
---

## Purpose
Canonical merge step that converts heterogeneous specialist outputs into a single `ReviewResult` and markdown summary.

## Input contract (`SummarizerAgentInput`)
- `reviewId`, `eventId`, `repositoryFullName`, `pullRequestNumber`
- `agentOutputs: AgentOutput<unknown>[]` from security/performance/code-quality branches

## Output contract (`AgentOutput<SummarizerAgentPayload>`)
- `payload.reviewResult: ReviewResult`
  - `decision`: `request_changes` if any error, `comment` if warnings only, else `approve`
  - `issues[]`: normalized issues derived from ranked findings
  - `model`: sorted concatenation of source models (fallback `summarizer-agent-v1`)
  - `latencyMs`: span from earliest input start to latest completion
- `payload.markdownSummary`: deterministic markdown with counts + top findings.
- `payload.findings[]`: ranked/deduped enriched findings with:
  - `source`, `confidence`, `impact`, `fingerprint`
- `payload.inputFindingCount` and `payload.dedupedFindingCount`.

## Ranking and dedupe
- Normalizes source (`security|performance|code_quality|unknown`) from finding shape.
- Dedupes by fingerprint `(path,line,title,message)` normalized text.
- Sort precedence: severity, confidence, impact, source weight, path, line, title, message.

## Warning and failure behavior
- Non-success input agent outputs and forwarded warnings become summarizer warnings (`status: "partial"`).
- Internal errors return `status: "failed"` with safe fallback `ReviewResult` and minimal markdown.
