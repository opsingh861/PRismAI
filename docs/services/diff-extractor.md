# Diff Extractor

The **diff-extractor** bridges webhook events and the review pipeline. It fetches PR diffs from the GitHub API, parses them into a structured format, applies token-budget-aware chunking, checks the review cache, and emits either a cache hit or a new review request.

**Package**: `packages/diff-extractor`  
**Role**: Kafka consumer + producer (no HTTP server)  
**Metrics port**: `9102` (env: `DIFF_EXTRACTOR_METRICS_PORT`)

## Responsibilities

1. Consume events from `pr.created` and `pr.updated`
2. Fetch the unified diff from the GitHub API using App authentication
3. Parse the unified diff into a structured `DiffContext`
4. Compute a SHA-256 content hash of the normalized diff
5. Check the Redis review cache
   - **Hit** → emit `review.completed` directly (no LLM call)
   - **Miss** → chunk the diff and emit `review.requested`
6. Invalidate cache entries on force-push events

## Diff fetching

Uses the Octokit GitHub App client to call:

```
GET /repos/{owner}/{repo}/pulls/{pull_number}
Accept: application/vnd.github.v3.diff
```

The response is a standard unified diff string. GitHub App auth is configured with `appId`, `privateKey`, and `installationId`.

## Unified diff parsing

`unified-diff.ts` implements a full line-by-line parser that produces a `DiffContext`:

```ts
interface DiffContext {
  eventId: string;
  repositoryFullName: string;
  pullRequestNumber: number;
  baseSha: string;
  headSha: string;
  files: DiffFile[];
  generatedAt: string;
}
```

Each `DiffFile` contains:
- `path`, `previousPath?` (for renames)
- `changeType`: `added | deleted | modified | renamed`
- `additions`, `deletions` counts
- `patch`: raw patch string
- `hunks[]`: structured `DiffHunk` with header, line ranges, and per-line `DiffHunkLine` objects

Every hunk line carries its type (`add | delete | context | meta`) and the old/new line numbers — critical for accurate inline comment placement.

## Token-budget chunking

Large PRs can exceed an LLM's context window. The chunker (`chunking.ts`) uses `js-tiktoken` with the `cl100k_base` encoding (compatible with GPT-4) to count tokens precisely.

**Algorithm:**

1. Decompose the `DiffContext` into per-hunk segments
2. Greedily pack segments into chunks until the token budget (`MAX_TOKENS_PER_CHUNK`, default 4,000) is reached
3. If a single hunk exceeds the budget, perform **line-level binary splitting** — finding the maximum number of lines that fit within the budget
4. Flush the current chunk and start a new one

Each chunk is a valid `DiffContext` with recalculated hunk headers (correct `@@ -old +new @@` ranges). The list of `DiffContextChunk[]` objects preserves chunk index for ordering.

## Diff hashing

A SHA-256 hash is computed over a normalized JSON representation of all diff chunks:

```ts
SHA256({
  baseSha,
  headSha,
  diffContexts: [/* files → hunks → lines (type, content, line numbers) */]
})
```

This hash is content-addressable: identical effective diffs (same changes, same base/head) always produce the same hash, regardless of event retries or PR re-opens.

## Cache behavior

| Scenario | Action |
|---|---|
| Cache hit (no force-push) | Emit `review.completed` with `cacheHit: true`; skip orchestration |
| Cache miss | Emit `review.requested` with chunked `diffContexts` |
| Force-push (`forced: true`) | Invalidate current hash + previous hash; proceed to miss path |

## Force-push invalidation

When a GitHub webhook includes `action: "synchronize"` and `forced: true`, the service invalidates both:
- The hash computed for the new force-pushed diff
- The hash from the previous event for the same PR (tracked in an in-memory map)

This prevents stale reviews from being served after a non-fast-forward history rewrite.

## Analytics events

For every processed event the extractor emits to `analytics.events`:

- **Cache hit**: `event_type: "cache_hit"`, `diff_hash`, `cache_hit: true`
- **Cache miss**: `event_type: "review_requested"`, `diff_hash`, `chunk_count`

## Environment variables

| Variable | Description |
|---|---|
| `DIFF_EXTRACTOR_METRICS_PORT` | Prometheus metrics port |
| `GITHUB_APP_ID` | GitHub App ID for Octokit auth |
| `GITHUB_APP_PRIVATE_KEY` | GitHub App RSA private key |
| `GITHUB_INSTALLATION_ID` | GitHub App installation ID |
| `KAFKA_BROKERS` | Kafka broker addresses |
| `KAFKA_TOPIC_PR_CREATED` | Subscribed topic |
| `KAFKA_TOPIC_PR_UPDATED` | Subscribed topic |
| `KAFKA_TOPIC_REVIEW_REQUESTED` | Published topic on cache miss |
| `KAFKA_TOPIC_REVIEW_COMPLETED` | Published topic on cache hit |
| `KAFKA_TOPIC_ANALYTICS_EVENTS` | Analytics events topic |
| `REDIS_URL` | Redis URL for review cache |
| `CACHE_TTL_SECONDS` | Review cache TTL (default: 604800 = 7 days) |
| `MAX_TOKENS_PER_CHUNK` | Per-chunk token budget (default: 4000) |
