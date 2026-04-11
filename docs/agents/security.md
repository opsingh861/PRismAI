# Security Agent

The **SecurityAgent** combines deterministic regex heuristics with optional LLM analysis to provide broad security coverage of pull request changes.

## Detection approach

The agent uses a **hybrid strategy** to maximize both speed and coverage:

```
Heuristic scan (always runs)
       +
LLM analysis (runs when: includeLlmAnalysis=true AND added lines ≤ maxPatchLinesForLlm)
       ↓
Merge → Deduplicate → Filter by risk score → Cap to maxFindings → Sort
```

## Heuristic rules

Seven deterministic regex rules scan newly added lines:

| Category | What it detects |
|---|---|
| `secret` | Hardcoded credentials, API keys, private key material, connection strings |
| `injection` | SQL injection sinks (`query(`, string concatenation into SQL) |
| `injection` | Command injection sinks (`exec(`, `spawn(`, `system(`) |
| `injection` | XSS sinks (`innerHTML =`, `document.write(`) |
| `injection` | `eval()` usage |
| `secret` | Weak crypto (`MD5`, `SHA1`, `DES`) |
| `cve_hint` | Manifest files (`package.json`, lockfiles) with known-vulnerable dependency versions |

Heuristic findings have pre-assigned risk scores (typically 0.75–0.95) and are not subject to the LLM's variability.

## LLM analysis

When enabled, the agent sends the diff to the LLM with a prompt targeting **OWASP Top 10** categories:

- A01: Broken Access Control
- A02: Cryptographic Failures
- A03: Injection
- A04: Insecure Design
- A05: Security Misconfiguration
- A06: Vulnerable and Outdated Components
- A07: Identification and Authentication Failures
- A08: Software and Data Integrity Failures
- A09: Security Logging and Monitoring Failures
- A10: Server-Side Request Forgery

LLM findings carry a `riskScore` provided by the model, normalized to `[0, 1]`.

## Output schema

```ts
interface SecurityFinding {
  path: string;
  line?: number;
  severity: 'info' | 'warning' | 'error';
  title: string;
  message: string;
  suggestion?: string;
  category: 'owasp' | 'secret' | 'injection' | 'cve_hint';
  riskScore: number;     // [0, 1]
  rationale: string;
  remediation: string;
  evidence: string;
  source: 'heuristic' | 'llm';
}

interface SecurityAgentPayload {
  findings: SecurityFinding[];
  thresholds: { minRiskScore: number; maxFindings: number };
  promptVersion: string;
}
```

## Filtering and thresholds

After merging and deduplicating heuristic + LLM findings:

1. Drop findings with `riskScore < minRiskScore` (default: **0.65**)
2. Sort by risk score (descending), then severity, path, line
3. Cap to `maxFindings` (default: **25**)

## Status model

| Status | Condition |
|---|---|
| `success` | Heuristic + (if enabled) LLM analysis both succeeded |
| `partial` | LLM analysis failed or was skipped; heuristic results still included |
| `failed` | Unexpected error in the heuristic scan itself |

## Configuration

```ts
interface SecurityAgentOptions {
  includeLlmAnalysis?: boolean;      // Default: true
  maxPatchLinesForLlm?: number;      // Default: 250 added lines
  minRiskScore?: number;             // Default: 0.65
  maxFindings?: number;              // Default: 25
  promptVersion?: string;            // Default: "security-agent-v1"
}
```

::: tip Performance tip
Set `includeLlmAnalysis: false` to run heuristic-only analysis for very fast, zero-LLM-cost security scanning. This is suitable for high-volume low-risk repositories.
:::

## Deduplication

Findings from both sources are merged and deduplicated by fingerprint: `category + path + title (normalized)`. When a heuristic and LLM finding match the same location, the one with the higher risk score is kept.
