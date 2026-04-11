# Multi-Agent Review DAG

The review-orchestrator executes a **LangGraph StateGraph** that coordinates three specialist AI agents in parallel, then aggregates their findings into a single authoritative review.

## DAG structure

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

## Node descriptions

### `routeChunks`

Distributes the incoming `DiffContext[]` chunks to three parallel agent queues. Every chunk goes to every agent — this is a fan-out, not a filter.

### `security` / `performance` / `codeQuality`

Each runs as an independent branch of the graph. Within each branch, all assigned chunks are processed **concurrently** via `Promise.all`. Results are sorted by `chunkIndex` to maintain deterministic ordering.

### `summarize`

Receives the union of all specialist `AgentOutput` arrays. The `SummarizerAgent`:

1. Normalizes all findings into a unified `FindingCandidate[]`
2. Deduplicates by fingerprint (normalized `path + line + title + message`)
3. Ranks by: **severity** → **confidence** → **impact** → **source weight** → `path` → `line`
4. Determines the review verdict
5. Generates `ReviewResult` and markdown summary

### `emit`

Publishes the final `ReviewEmitPayload` to Kafka, writes the review to the Redis cache, and emits an analytics event. Runs with `Promise.allSettled` so partial failures are captured without blocking analytics.

## Input and output contracts

### Input (`ReviewGraphInput`)

```ts
{
  reviewId: string;            // UUID for this review run
  eventId: string;             // Originating webhook event ID
  repositoryFullName: string;  // "owner/repo"
  pullRequestNumber: number;
  baseSha: string;
  headSha: string;
  diffHash: string;            // SHA-256 of normalized diff content
  diffContexts: DiffContext[]; // Token-budgeted diff chunks
  requestedAt: string;         // ISO-8601 timestamp
}
```

### Output (`ReviewResult`)

```ts
{
  reviewId: string;
  decision: 'approve' | 'comment' | 'request_changes';
  summary: string;
  issues: ReviewIssue[];
  model: string;
  createdAt: string;
}
```

### `ReviewIssue`

```ts
{
  path: string;
  line?: number;
  severity: 'info' | 'warning' | 'error';
  title: string;
  message: string;
  suggestion?: string;
}
```

## Review verdict logic

| Condition | Decision |
|---|---|
| Any finding with `severity === "error"` | `request_changes` |
| Only `warning` severity findings | `comment` |
| Only `info` severity or no findings | `approve` |

## Agent output status model

Each specialist agent returns an `AgentOutput` with one of three statuses:

| Status | Meaning |
|---|---|
| `success` | All findings are valid and complete |
| `partial` | Some findings were discarded due to validation failures; valid findings are still included |
| `failed` | LLM error or unexpected exception; findings array is empty |

The summarizer propagates `partial` status when any input agent returned non-success. The review is still published in all cases.

## Observability

- Each agent logs token usage (`promptTokens`, `completionTokens`, `totalTokens`)
- The summarizer logs input finding count and deduped finding count
- The emit node records duration from `requestedAt` to `completedAt`
- All warnings from agents and emit are aggregated into `ReviewState.warnings`

## Agents

| Agent | Focus |
|---|---|
| [Code Quality Agent](/agents/code-quality) | Naming, complexity, DRY violations, anti-patterns, dead code |
| [Security Agent](/agents/security) | OWASP Top 10, secrets, injection, weak crypto (hybrid heuristic + LLM) |
| [Performance Agent](/agents/performance) | N+1 queries, memory leaks, O(n²) hotspots, missing pagination |
| [Summarizer Agent](/agents/summarizer) | Aggregation, deduplication, ranking, verdict, markdown generation |
