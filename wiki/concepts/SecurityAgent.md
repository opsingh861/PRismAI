---
title: SecurityAgent
type: concept
status: active
updated: 2026-04-06
tags: [review, agent, security]
---

## Purpose
Hybrid security reviewer combining deterministic regex heuristics with optional bounded LLM analysis.

## Input contract
- `run(context: DiffContext)`.
- Heuristic scan runs on added lines in changed patches.
- Optional LLM analysis runs only when `includeLlmAnalysis=true` and added lines <= `maxPatchLinesForLlm` (default 250).

## Output contract (`AgentOutput<SecurityAgentPayload>`)
- `payload.findings[]` include:
  - `path`, `line?`, `severity`, `title`, `message`, `suggestion?`
  - `category`: `owasp|secret|injection|cve_hint`
  - `riskScore` in `[0,1]`
  - `rationale`, `remediation`, `evidence`
  - `source`: `heuristic|llm`
- `payload.thresholds`: applied `minRiskScore` and `maxFindings`.
- `payload.promptVersion`: prompt identifier (default `security-agent-v1`).
- Findings are deduped and sorted by risk/severity/path/line.

## Detection coverage
- Secrets and private key material.
- SQL/command injection patterns.
- XSS sink and weak crypto signals.
- Manifest-file CVE hints (`package.json`, lockfiles, etc.).

## Threshold behavior
- Drops findings below `minRiskScore` (default 0.65).
- Caps findings count to `maxFindings` (default 25).

## Failure and partial behavior
- LLM failure or skip yields `status: "partial"` with warning and heuristic-only result.
- Unexpected agent error yields `status: "failed"` with empty findings and `errorMessage`.
