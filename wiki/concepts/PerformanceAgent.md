---
title: PerformanceAgent
type: concept
status: active
updated: 2026-04-06
tags: [review, agent, performance]
---

## Purpose
LLM-based specialist for four bounded performance classes in changed code:
1. `n_plus_one_query`
2. `memory_leak`
3. `quadratic_hotspot`
4. `missing_pagination`

## Input contract
- `run(diffContext: DiffContext)`.
- Prompt context includes bounded files (`maxFiles`, default 80) and truncated patches (`maxPatchCharacters`, default 4000).
- Uses deterministic prompt defaults (`temperature=0`, `topP=1`).

## Output contract (`AgentOutput<PerformanceAgentPayload>`)
- `payload.repositoryFullName`, `payload.pullRequestNumber`.
- `payload.summary`: model summary or fallback.
- `payload.findings[]`:
  - `path` (must be in changed files), `line?`
  - `severity`: `info|warning|error`
  - `title`, `message`, `suggestion`
  - `category`: one of the four supported categories
  - `performanceImpact`: `low|medium|high|critical`
- `payload.model`: model name.
- `payload.tokenUsage`: prompt/completion/total tokens.

## Validation behavior
- Extracts first JSON object from model output.
- Drops findings with invalid schema, unknown path, invalid category/severity/impact.
- Sorts normalized findings by path, line, then title.
- Any dropped finding creates warnings and sets `status: "partial"`.

## Failure behavior
- On LLM errors returns `status: "failed"` with empty findings and zeroed token usage.
