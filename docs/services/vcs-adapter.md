# VCS Adapter

The **vcs-adapter** is the final stage in the review pipeline. It consumes completed review events and publishes the AI-generated feedback back to GitHub as inline comments, a PR summary, and a Check Run.

**Package**: `packages/vcs-adapter`  
**Role**: Kafka consumer + producer (no HTTP server)  
**Metrics port**: `9106` (env: `VCS_ADAPTER_METRICS_PORT`)

## Responsibilities

1. Consume events from `review.completed`
2. Post inline review comments on specific changed lines
3. Post a full markdown summary comment on the PR
4. Create or update a GitHub Check Run with the review conclusion
5. Emit analytics events recording outcomes, latencies, and error details

## VCS Adapter interface

The service is built around a provider-agnostic interface, making it straightforward to add GitLab, Bitbucket, or other VCS providers in the future:

```ts
interface VCSAdapter {
  postInlineComment(request: PostInlineCommentRequest): Promise<PostInlineCommentResponse>;
  postSummaryComment(request: PostSummaryCommentRequest): Promise<PostSummaryCommentResponse>;
  updateCheckStatus(request: UpdateCheckStatusRequest): Promise<UpdateCheckStatusResponse>;
}
```

The current implementation is `GitHubAdapter` in `src/adapters/github.ts`.

## GitHub implementation

### Authentication

Uses `@octokit/auth-app` with GitHub App credentials (`GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_INSTALLATION_ID`). Token rotation is handled automatically by Octokit.

### Inline comments

For each review issue that includes a `line` number:

```
POST /repos/{owner}/{repo}/pulls/{pull_number}/comments
{
  "body": "**ERROR** Issue title\n\nIssue message\n\nSuggested fix:\n...",
  "commit_id": "{headSha}",
  "path": "{file.path}",
  "line": {issue.line},
  "side": "RIGHT"
}
```

Issues without a `line` are skipped (counted as `inlineSkipped` in analytics).

### Summary comment

```
POST /repos/{owner}/{repo}/issues/{pull_number}/comments
{ "body": "{markdownSummary}" }
```

The `markdownSummary` field from the summarizer is preferred; falls back to `reviewResult.summary`.

### Check Run

1. Lists existing check runs for the PR head SHA
2. If a check run named `"PRismAI Review"` already exists → `PATCH` it
3. Otherwise → `POST` a new check run

Decision → conclusion mapping:

| Review decision | Check conclusion |
|---|---|
| `approve` | `success` |
| `request_changes` | `failure` |
| `comment` | `neutral` |

### Rate limit handling

All GitHub API calls go through `requestWithRetry` which:

1. Detects rate-limit errors: `429` status, `403` with `x-ratelimit-remaining: 0`, or messages containing "rate limit exceeded", "secondary rate limit", or "abuse detection"
2. Reads `Retry-After` or `x-ratelimit-reset` headers to determine wait time
3. Falls back to exponential backoff: `initialDelay × 2^attempt`, capped at 60 seconds
4. Gives up after `maxRetries` (default: 3) and surfaces a clear error

## Analytics events

After each review is published, two analytics events are emitted:

**`comment_posted`** — tracks inline comment outcomes:
- `inline_posted`, `inline_failed`, `inline_skipped`
- `summary_posted`
- `outcome: "success" | "failure"`

**`review_completed`** — tracks check run and latency:
- `check_status_updated`, `check_conclusion`
- `latency_ms` (from `reviewResult.createdAt` → `completedAt`)
- `overall_outcome: "success" | "failure"`

## Error handling

VCS side effects use `Promise.allSettled` — a failure in one operation does not block the others. Analytics events are always emitted, even when VCS operations fail. If any VCS operation failed, the service throws `AggregateError` after analytics emission, triggering Kafka consumer retry.

## Environment variables

| Variable | Description |
|---|---|
| `VCS_ADAPTER_METRICS_PORT` | Prometheus metrics port |
| `GITHUB_APP_ID` | GitHub App ID |
| `GITHUB_APP_PRIVATE_KEY` | RSA private key |
| `GITHUB_INSTALLATION_ID` | GitHub App installation ID |
| `KAFKA_BROKERS` | Kafka broker addresses |
| `KAFKA_TOPIC_REVIEW_COMPLETED` | Subscribed topic |
| `KAFKA_TOPIC_ANALYTICS_EVENTS` | Analytics events topic |

## Extending to other VCS providers

To add GitLab support (for example):

1. Implement `VCSAdapter` in `src/adapters/gitlab.ts`
2. Map the adapter's three operations to GitLab's Merge Request API
3. Inject it: `createVcsAdapterService({ adapter: createGitLabAdapter() })`

No changes to the service orchestration layer are required.
