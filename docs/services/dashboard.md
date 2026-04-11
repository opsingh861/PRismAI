# Dashboard

The **dashboard** is a React single-page application that visualizes PRismAI analytics. It is served as a static bundle by Nginx and communicates exclusively with the Analytics API.

**Package**: `packages/dashboard`  
**Port**: `3000` (env: `DASHBOARD_PORT`)  
**Framework**: React 18 + Vite 5  
**Charts**: Chart.js 4 + react-chartjs-2  
**Served by**: Nginx

## Pages

The dashboard has five pages, navigable via the top tab bar:

### Overview

Key performance indicators for the selected date range:

- **Total events** — all pipeline events recorded
- **Reviews completed** — total AI reviews published
- **Issues found** — total issues detected across all reviews
- **Average latency** — mean review-to-publish time in milliseconds
- **Cache hit rate** — percentage of reviews served from cache

### Trends

Time-series charts showing how volume and issue detection change over time. Useful for spotting traffic spikes and correlating them with team activity.

### Issues

Bar chart of issues found per time bucket, filterable by repository. Helps identify which time periods generate the most findings.

### Performance

Latency metrics with four time-series lines: average, p50, p95, and max. Surfaces tail latency outliers and tracks the impact of LLM provider or model changes.

### Repos

Leaderboard of top repositories ranked by volume, issues found, or average latency. Includes per-repo cache hit rates.

## Date range filter

A date range picker in the top bar controls all pages simultaneously. The default range is the last 30 days. Start and end dates are validated to prevent invalid ranges (start after end).

## Data fetching

Each page calls the corresponding Analytics API endpoint:

| Page | Endpoint |
|---|---|
| Overview | `/api/analytics/summary` |
| Trends | `/api/analytics/volume` |
| Issues | `/api/analytics/issues` |
| Performance | `/api/analytics/latency` |
| Repos | `/api/analytics/repos/top` |

The API base URL is proxied through Nginx at runtime, so the dashboard JavaScript makes requests to `/api/analytics/*` without needing to know the backend host.

## Building

```bash
# Development server with hot reload
pnpm --filter @prismai/dashboard dev

# Production build
pnpm --filter @prismai/dashboard build
```

The production build outputs to `packages/dashboard/dist/` and is copied into the Nginx container during `docker compose build`.

## Testing

```bash
pnpm --filter @prismai/dashboard test
```

Tests use Vitest + React Testing Library and cover:

- Component rendering and snapshot tests
- Page component interaction tests
- End-to-end integration test simulating a webhook event through to dashboard display (`webhook-to-dashboard.e2e.test.tsx`)
