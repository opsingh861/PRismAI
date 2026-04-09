---
title: CodeQualityAgent
type: concept
status: active
updated: 2026-04-06
tags: [review, agent, code-quality]
---

## Purpose
LLM-based reviewer for changed files, focused on naming, complexity, DRY violations, anti-patterns, and dead-code signals.

## Input contract
- `run(diff: DiffContext)` / `review(diff: DiffContext)` (aliases).
- Uses only changed files from `diff.files`.
- Prompt is bounded by `maxFiles` (default 25) and `maxPatchCharsPerFile` (default 2000).

## Output contract (`AgentOutput<CodeQualityPayload>`)
- `stage: "review"`, `agent: "code-quality-agent"` (overrideable).
- `payload.summary`: model summary or deterministic fallback.
- `payload.findings[]`:
  - `path` (must be in changed files), `line?`
  - `category`: `naming|complexity|dry|anti-pattern|dead-code`
  - `severity`: normalized to `info|warning|error`
  - `confidence` in `[0,1]`
  - `title`, `message`, `actionableMessage`, optional `evidence`
- `payload.model`: provider model string.
- `status`: `success`, `partial` (discarded/invalid findings), or `failed` (LLM error).

## Validation and normalization
- Discards findings with unknown paths or invalid schema.
- Maps severities (`critical|high -> error`, `medium -> warning`).
- Normalizes confidence from number or percentage-like string.
- Emits warning if any finding is discarded.

## Failure behavior
- On LLM error: returns `status: "failed"` with empty findings and `errorMessage`.
