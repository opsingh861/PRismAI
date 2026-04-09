---
title: VCS Adapter Service
type: concept
status: draft
updated: 2026-04-06
tags: [vcs, github, adapter, kafka]
---

## Summary
`packages/vcs-adapter` consumes `review.completed`, publishes review outputs to VCS via the `VCSAdapter` contract, then emits operational analytics events.

See also: [Kafka Topology](./KafkaTopology.md), [ReviewOrchestrator](./ReviewOrchestrator.md), [Analytics Consumer](./AnalyticsConsumer.md).

## Adapter Interface (`src/vcs-adapter.ts`)
`VCSAdapter` exposes three provider-agnostic operations:
- `postInlineComment(request)`
- `postSummaryComment(request)`
- `updateCheckStatus(request)`

Core contracts include:
- Repository ref: `{ owner, name }`
- Change request ref: `{ number }`
- Inline location: `path`, `line`, optional side/range, optional `commitSha`
- Check run status model: `queued | in_progress | completed` with typed conclusions

## GitHub Implementation (`src/adapters/github.ts`)
`createGitHubAdapter()` builds a `GitHubAdapter` over Octokit App auth (`GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_INSTALLATION_ID`).

Operation mapping:
- Inline comments -> `POST /repos/{owner}/{repo}/pulls/{pull_number}/comments`
- Summary comments -> `POST /repos/{owner}/{repo}/issues/{issue_number}/comments`
- Check status -> list check runs on head SHA, then `PATCH` existing or `POST` new check run

Provider guardrails:
- Rejects non-`github` provider values.
- Requires `location.commitSha` for new inline threads.
- Requires `conclusion` when check status is `completed`.

## Consumer Flow (`src/service.ts`)
1. Start Kafka consumer/producer and subscribe to `KAFKA_TOPIC_REVIEW_COMPLETED`.
2. On each `review.completed` event:
   - Parse `repositoryFullName` into `{ owner, name }`.
   - Publish inline comments for issues with `line`; count skipped issues without `line`.
   - Publish one summary comment (`markdownSummary` preferred over `reviewResult.summary`).
   - Publish completed check run with conclusion mapped from decision:
     - `approve -> success`
     - `request_changes -> failure`
     - otherwise `neutral`
3. Emit two analytics events to `KAFKA_TOPIC_ANALYTICS_EVENTS`:
   - `comment_posted` / `vcs_comments_published`
   - `review_completed` / `vcs_check_status_updated`
4. If any VCS side effect failed, throw `AggregateError` after analytics emission.

## Data Flow
`review-orchestrator` -> Kafka `review.completed` -> `VcsAdapterService` -> `VCSAdapter` (GitHub API) -> GitHub PR comments/check run  
`VcsAdapterService` -> Kafka `analytics.events` -> `analytics-consumer`

## Failure and Retry Behavior
- VCS side effects use `Promise.allSettled` so partial success is recorded.
- Service behavior on partial failure:
  - Continues building/sending analytics events (`overall_outcome: failure`, error fields populated).
  - Throws `AggregateError('Failed to publish one or more VCS side effects.')`.
- GitHub API retries are implemented in `requestWithRetry` for rate-limit/abuse-style failures (`429`, qualifying `403`):
  - Honors `retry-after` when present.
  - Otherwise uses `x-ratelimit-reset` delay.
  - Falls back to bounded exponential backoff.
  - Defaults: `maxRetries=3`, `initialRetryDelayMs=1000`, max delay `60000ms`.
- Non-retriable failures (or exhausted retries) are surfaced as explicit GitHub API errors.

## Extension Model
Current default wiring is GitHub (`createGitHubAdapter()`), but extension points already exist:
- Implement `VCSAdapter` for another provider (e.g., GitLab/Bitbucket).
- Inject it through `createVcsAdapterService({ adapter })`.
- Keep request/response mapping inside the provider adapter; keep service orchestration unchanged.

To support mixed providers from events, service routing would need to evolve from the current hardcoded `provider: 'github'` calls to provider-aware dispatch.
