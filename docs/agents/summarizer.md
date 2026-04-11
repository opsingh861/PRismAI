# Summarizer Agent

The **SummarizerAgent** is the final aggregation step in the review pipeline. It receives the heterogeneous outputs of the three specialist agents and produces a single, authoritative `ReviewResult` and markdown summary.

## Responsibilities

1. **Normalize** findings from all agents into a unified `FindingCandidate[]` shape
2. **Deduplicate** by fingerprint to remove equivalent findings from multiple chunks or agents
3. **Rank** findings by severity, confidence, and impact
4. **Decide** the review verdict (approve / comment / request_changes)
5. **Generate** a structured `ReviewResult` and a human-readable markdown summary

## Input contract

```ts
interface SummarizerAgentInput {
  reviewId: string;
  eventId: string;
  repositoryFullName: string;
  pullRequestNumber: number;
  agentOutputs: AgentOutput<unknown>[];   // From security, performance, codeQuality
}
```

## Normalization

Each specialist agent produces findings in a slightly different shape. The summarizer normalizes them into a common `FindingCandidate`:

```ts
interface FindingCandidate {
  path: string;
  line?: number;
  severity: 'info' | 'warning' | 'error';
  confidence: number;   // [0, 1]
  impact: 'low' | 'medium' | 'high' | 'critical';
  title: string;
  message: string;
  suggestion?: string;
  source: 'security' | 'performance' | 'code_quality' | 'unknown';
  fingerprint: string;  // Deterministic hash of normalized path+line+title+message
}
```

## Deduplication

Finding deduplication uses a fingerprint based on the normalized concatenation of `path + line + title + message` (whitespace-normalized, lowercased). When two findings have the same fingerprint, the one with the higher severity and confidence is kept.

This eliminates duplicates that arise when:
- The same file appears in multiple chunks
- Two agents independently identify the same issue

The summarizer reports both `inputFindingCount` (before dedup) and `dedupedFindingCount` (after) for diagnostics.

## Ranking

After deduplication, findings are sorted by the following priority (highest first):

1. **Severity**: `error` > `warning` > `info`
2. **Confidence**: higher confidence ranks higher
3. **Impact**: `critical` > `high` > `medium` > `low`
4. **Source weight**: `security` > `performance` > `code_quality`
5. **Path** (alphabetical)
6. **Line** (ascending)
7. **Title** (alphabetical)

## Review verdict

| Condition | Decision |
|---|---|
| Any finding with `severity === "error"` | `request_changes` |
| At least one `warning`, no `error` | `comment` |
| Only `info` findings or no findings | `approve` |

## Markdown summary

The generated summary is posted as a PR comment. It includes:

- Review decision banner (`✅ Approved`, `⚠️ Comment`, `❌ Changes Requested`)
- Total finding counts by severity
- Top findings (up to N), each with path, severity, title, and suggestion
- Agent status warnings (for partial/failed agents)

## Output contract

```ts
interface SummarizerAgentPayload {
  reviewResult: ReviewResult;
  markdownSummary: string;
  findings: FindingCandidate[];      // Ranked, deduped
  inputFindingCount: number;
  dedupedFindingCount: number;
}
```

```ts
interface ReviewResult {
  reviewId: string;
  decision: 'approve' | 'comment' | 'request_changes';
  summary: string;
  issues: ReviewIssue[];
  model: string;           // Sorted, deduplicated list of source model names
  createdAt: string;
  latencyMs?: number;      // End-to-end span from earliest agent start to summarizer complete
}
```

## Status model

| Status | Condition |
|---|---|
| `success` | Normal aggregation; all specialists succeeded |
| `partial` | One or more input agents had non-success status; results still included |
| `failed` | Internal summarizer error; a safe fallback `ReviewResult` is returned with `decision: "comment"` |

::: info Safe fallback
Even when the summarizer itself fails, a minimal `ReviewResult` is always emitted so the pipeline does not stall. The fallback includes an error message in the summary and an empty issues array.
:::
