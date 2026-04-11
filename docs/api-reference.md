# HTTP API Reference

PRismAI exposes two HTTP services: the **webhook-service** and the **analytics-api**.

## Webhook Service (port 3001)

### `POST /webhooks/github`

Receives and processes GitHub webhook events.

**Headers (required):**

| Header | Description |
|---|---|
| `X-GitHub-Event` | Event type (e.g., `pull_request`) |
| `X-GitHub-Delivery` | Unique delivery UUID |
| `X-Hub-Signature-256` | HMAC-SHA256 signature: `sha256=<hex>` |
| `Content-Type` | `application/json` |

**Response — 202 Accepted (success):**

```json
{
  "status": "accepted",
  "deliveryId": "abc-123",
  "eventType": "pull_request",
  "action": "opened",
  "publishedTopic": "pr.created"
}
```

**Response — 200 OK (duplicate delivery):**

```json
{
  "status": "duplicate",
  "deliveryId": "abc-123",
  "message": "Duplicate delivery 'abc-123' already processed within 24h."
}
```

**Error responses:**

| Status | Condition |
|---|---|
| `400` | Missing headers, empty body, or invalid JSON |
| `401` | Invalid HMAC signature |
| `422` | Unsupported GitHub event type |
| `503` | Redis or Kafka temporarily unavailable |

---

### `GET /health`

**Response — 200 OK:**
```json
{"ok": true}
```

---

### `GET /metrics`

Prometheus metrics in text format.

---

## Analytics API (port 3004)

All analytics endpoints support the following **common query parameters:**

| Parameter | Type | Default | Constraints |
|---|---|---|---|
| `start` | ISO-8601 string | now − 24h | Must be before `end` |
| `end` | ISO-8601 string | now | Max range: 365 days from `start` |
| `bucket` | `hour` \| `day` | `hour` | — |
| `repoId` | positive integer | — | Optional filter |
| `repoOwner` | string | — | Optional filter |
| `repoName` | string | — | Optional filter |

All responses include a `meta` object:

```json
{
  "meta": {
    "start": "2026-04-01T00:00:00.000Z",
    "end": "2026-04-11T00:00:00.000Z",
    "bucket": "day",
    "filters": { "repoOwner": "my-org" },
    "generatedAt": "2026-04-11T09:00:00.000Z"
  },
  "data": { ... }
}
```

---

### `GET /api/analytics/summary`

Aggregate totals for the selected date range.

**Response `data`:**

```json
{
  "totalEvents": 4820,
  "reviewsCompleted": 312,
  "issuesFound": 1047,
  "avgLatencyMs": 3241.5,
  "maxLatencyMs": 12800,
  "cacheHitRate": 0.347
}
```

| Field | Description |
|---|---|
| `totalEvents` | All pipeline events in range |
| `reviewsCompleted` | Reviews where `event_type = 'review_completed'` |
| `issuesFound` | Sum of `issue_count` for completed reviews |
| `avgLatencyMs` | Average review latency (`null` if no latency data) |
| `maxLatencyMs` | Maximum review latency (`null` if no latency data) |
| `cacheHitRate` | `cache_hits / (cache_hits + cache_misses)` (`null` if no cache events) |

---

### `GET /api/analytics/volume`

Time-series event volume, bucketed by `hour` or `day`.

**Response `data`:** array of:

```json
[
  { "bucket": "2026-04-10T00:00:00.000Z", "volumeEvents": 482 },
  { "bucket": "2026-04-11T00:00:00.000Z", "volumeEvents": 391 }
]
```

---

### `GET /api/analytics/issues`

Time-series issues detected, bucketed by `hour` or `day`.

**Response `data`:** array of:

```json
[
  { "bucket": "2026-04-10T00:00:00.000Z", "issuesFound": 104 },
  { "bucket": "2026-04-11T00:00:00.000Z", "issuesFound": 87 }
]
```

---

### `GET /api/analytics/latency`

Time-series latency statistics. Sources from raw `review_events` rows for accurate percentile calculations.

**Response `data`:** array of:

```json
[
  {
    "bucket": "2026-04-10T00:00:00.000Z",
    "avgLatencyMs": 3241.5,
    "p50LatencyMs": 2800,
    "p95LatencyMs": 8100,
    "maxLatencyMs": 12800
  }
]
```

Fields are `null` when no latency data exists for a bucket.

---

### `GET /api/analytics/repos/top`

Top repositories ranked by a chosen metric.

**Additional query parameters:**

| Parameter | Type | Default | Constraints |
|---|---|---|---|
| `limit` | integer | `10` | 1–50 |
| `metric` | `volume` \| `issues` \| `latency` | `volume` | Ranking dimension |

**Response `data`:** array of:

```json
[
  {
    "repoId": 123456,
    "repoOwner": "my-org",
    "repoName": "my-repo",
    "volumeEvents": 1204,
    "reviewsCompleted": 89,
    "issuesFound": 312,
    "avgLatencyMs": 2900,
    "cacheHitRate": 0.42
  }
]
```

---

### `GET /api/analytics/cache-hit-rate`

Time-series cache performance, bucketed by `hour` or `day`.

**Response `data`:** array of:

```json
[
  {
    "bucket": "2026-04-10T00:00:00.000Z",
    "cacheHits": 48,
    "cacheMisses": 91,
    "hitRate": 0.345
  }
]
```

`hitRate` is `null` when `cacheHits + cacheMisses === 0`.

---

### `GET /health`

**Response — 200 OK:**
```json
{"ok": true}
```

---

### `GET /metrics`

Prometheus metrics in text format.

---

## Error responses

All endpoints return errors in this format:

```json
{ "error": "Invalid date range: start must be before end." }
```

| Status | Condition |
|---|---|
| `400` | Invalid query parameters (bad dates, invalid metric, out-of-range limit) |
| `500` | Database or internal server error |
