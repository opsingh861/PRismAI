# Contributing

Thank you for your interest in contributing to PRismAI! This guide covers how to set up the development environment, run tests, and follow the project's conventions.

## Prerequisites

| Tool | Version |
|---|---|
| Node.js | 20 LTS or later |
| pnpm | 9.12+ |
| Docker + Docker Compose | 24+ |

## Development setup

```bash
# Clone the repo
git clone https://github.com/opsingh861/PRismAI.git
cd PRismAI

# Install all workspace dependencies
pnpm install

# Copy environment config
cp .env.example .env
# Edit .env with your secrets (see Configuration docs)
```

## Project structure

```
PRismAI/
├── packages/
│   ├── shared/               # Shared utilities (LLM client, OTel, env config)
│   ├── event-bus/            # Typed Kafka producer/consumer wrappers
│   ├── webhook-service/      # GitHub webhook receiver
│   ├── diff-extractor/       # Diff fetching, parsing, chunking
│   ├── review-orchestrator/  # LangGraph multi-agent review DAG
│   ├── vcs-adapter/          # GitHub comment/check run publisher
│   ├── analytics-consumer/   # Kafka → TimescaleDB + Redis
│   ├── analytics-api/        # Analytics REST API
│   └── dashboard/            # React analytics dashboard
├── docs/                     # This documentation site (VitePress)
├── wiki/                     # Architecture knowledge base
├── monitoring/               # Prometheus and Grafana config
├── scripts/                  # Kafka topic provisioning
├── docker-compose.yml        # Full local stack
└── .env.example              # Environment variable template
```

## Running the full stack

```bash
# Start all 12 containers
docker compose up -d --build

# Provision Kafka topics (first run only)
.\scripts\provision-kafka-topics.ps1   # Windows
# or manually on Linux/macOS — see Getting Started docs

# Run database migrations (first run only)
pnpm --filter @prismai/analytics-consumer migrate
```

## Development commands

```bash
# Run all tests
pnpm test

# Type-check all packages
pnpm typecheck

# Lint all packages
pnpm lint

# Auto-fix formatting
pnpm format:write

# Build all packages
pnpm build
```

### Package-specific commands

```bash
# Test a specific package
pnpm --filter @prismai/review-orchestrator test

# Build a specific package
pnpm --filter @prismai/shared build

# Start dashboard in dev mode (with hot reload)
pnpm --filter @prismai/dashboard dev

# Start docs site in dev mode
pnpm --filter @prismai/docs dev
```

## Testing

PRismAI uses **Vitest** for all packages and **React Testing Library** for the dashboard.

```
packages/
  shared/                      → review-cache.test.ts
  event-bus/                   → index.test.ts
  webhook-service/             → routes/github.test.ts, normalization/, idempotency/
  diff-extractor/              → index.test.ts, chunking.test.ts, unified-diff.test.ts
  review-orchestrator/         → agents/*.test.ts, graph/review-graph.test.ts
  vcs-adapter/                 → adapters/github.test.ts, service.test.ts
  analytics-consumer/          → index.test.ts
  analytics-api/               → index.test.ts
  dashboard/                   → App.test.tsx, components/, pages/, *.e2e.test.tsx
```

Tests use dependency injection throughout — all LLM calls, Kafka producers/consumers, and Redis/DB clients can be substituted with mocks without test-specific production code.

## Code conventions

### TypeScript

- **Strict mode** is enabled in all packages (`tsconfig.base.json`)
- Prefer `interface` over `type` for object shapes
- Use `readonly` for array types that should not be mutated
- Exhaustive checks on discriminated unions with `never` as the default case

### Module system

All packages use **ES Modules** (`"type": "module"` in package.json). Use `.js` extensions in relative imports (TypeScript resolves them to `.ts` at compile time).

### Error handling

- Use typed error classes (e.g., `LlmClientError`) instead of `new Error()`
- Propagate errors with `{ cause: originalError }` where applicable
- Agents must never throw unhandled exceptions — return `status: "failed"` instead

### Logging

Use the `createServiceLogger` helper from `@prismai/shared`. Always spread `getActiveLogContext()` into log calls inside active OTel spans:

```ts
logger.info({ ...getActiveLogContext(), eventId }, 'Processing event');
```

### Environment variables

Add new config to `packages/shared/src/config/env.ts` using Zod schema validation. Never read `process.env` directly in service code — use the typed `getEnv()` helper.

## Making changes

1. Create a feature branch from `main`
2. Make changes following the conventions above
3. Run `pnpm test && pnpm typecheck && pnpm lint` before opening a PR
4. Write or update tests for any new behavior
5. Update documentation (this docs site and/or `wiki/`) for architectural changes
6. Open a pull request — PRismAI will automatically review it!

## Adding a new LLM agent

1. Create `packages/review-orchestrator/src/agents/your-agent.ts`
2. Implement the `AgentRunner` interface: `run(diff: DiffContext): Promise<AgentOutput<YourPayload>>`
3. Write comprehensive unit tests with mocked LLM responses
4. Register the agent as a new node in `review-graph.ts`
5. Update the `SummarizerAgent` normalization to handle your finding shape
6. Document the agent in `docs/agents/your-agent.md`

## Adding a new analytics endpoint

1. Add the route to `packages/analytics-api/src/index.ts`
2. Write a SQL query against `repo_stats` or `review_events`
3. Add Redis response caching with an appropriate TTL
4. Document the endpoint in `docs/api-reference.md`
5. Connect it to the dashboard if applicable

## Docs site

The documentation site lives in `docs/` and is built with VitePress.

```bash
# Development server
pnpm --filter @prismai/docs dev
# → opens at http://localhost:5173

# Production build
pnpm --filter @prismai/docs build

# Preview production build
pnpm --filter @prismai/docs preview
```

Edit any `.md` file in `docs/` and the dev server will hot-reload immediately.
