# Review Orchestrator

The **review-orchestrator** is the AI core of PRismAI. It consumes `review.requested` events and executes a LangGraph DAG that fans out each diff chunk to three specialist agents in parallel, aggregates their findings, and emits a completed review.

**Package**: `packages/review-orchestrator`  
**Role**: Kafka consumer + producer (no HTTP server)  
**Metrics port**: `9103` (env: `REVIEW_ORCHESTRATOR_METRICS_PORT`)  
**Key dependency**: `@langchain/langgraph` v0.2.56

## LangGraph DAG

```mermaid
flowchart TD
  A[START] --> B[routeChunks]
  B --> C[security agent]
  B --> D[performance agent]
  B --> E[codeQuality agent]
  C --> F[summarize]
  D --> F
  E --> F
  F --> G[emit]
  G --> H[END]
```

### Node: `routeChunks`

Receives the list of `DiffContext` chunks from the event and creates three parallel queues — one per specialist agent. Every chunk is dispatched to all three agents.

### Nodes: `security`, `performance`, `codeQuality`

Each agent node processes all its assigned chunks concurrently (using `Promise.all`). Results are collected as `AgentOutput[]` arrays sorted by `chunkIndex`.

See [AI Agents](/agents/) for detailed agent documentation.

### Node: `summarize`

Receives all three `AgentOutput[]` arrays. The `SummarizerAgent`:

1. Normalizes findings from all agents into a unified shape
2. Deduplicates by fingerprint (`path + line + title + message`)
3. Ranks remaining findings: severity → confidence → impact → source weight
4. Derives the review verdict:
   - Any `error`-severity finding → `request_changes`
   - Only `warning`-severity findings → `comment`
   - All `info` or no findings → `approve`
5. Generates a structured `ReviewResult` and a Markdown summary

### Node: `emit`

Assembles the `ReviewEmitPayload` and then:

1. Publishes `review.completed` to Kafka
2. Writes the review result to the Redis cache (keyed by `diffHash`, TTL 7 days)
3. Emits an analytics event to `analytics.events`

Steps 1 and 2 run concurrently via `Promise.allSettled`. Analytics emission happens regardless of whether steps 1/2 succeeded.

## State schema

```ts
interface ReviewState {
  // Input
  reviewId: string;
  eventId: string;
  repositoryFullName: string;
  pullRequestNumber: number;
  baseSha: string;
  headSha: string;
  diffHash: string;
  diffContexts: DiffContext[];
  requestedAt: string;

  // Routing
  chunkRouting: Record<string, DiffContext[]>;

  // Agent outputs
  securityOutputs: AgentOutput[];
  performanceOutputs: AgentOutput[];
  codeQualityOutputs: AgentOutput[];

  // Aggregation
  summaryOutput: AgentOutput<SummarizerAgentPayload>;
  emitPayload: ReviewEmitPayload;
  warnings: string[];
}
```

## Failure semantics

| Scenario | Behavior |
|---|---|
| Individual agent LLM failure | Agent returns `status: "failed"` with empty findings; graph continues |
| Partial agent output | Agent returns `status: "partial"`; summarizer propagates partial status |
| Emit publish failure | AggregateError thrown after analytics event is sent |
| No emit publisher configured | Graph succeeds with a warning; no Kafka or cache write |

## Configuration options

The orchestrator accepts dependency injection via `ReviewGraphOptions`:

```ts
interface ReviewGraphOptions {
  agents?: {
    security?: AgentRunner;
    performance?: AgentRunner;
    codeQuality?: AgentRunner;
    summarizer?: SummarizerRunner;
  };
  emitNode?: ReviewEmitFunction;
  emitDependencies?: ReviewEmitNodeDependencies;
  now?: () => Date;
}
```

This allows unit tests to stub all LLM calls and Kafka/cache writes without changing production code.

## LLM client

All agents use the shared `LlmClient` from `@prismai/shared`. The client supports three providers, switchable via `LLM_PROVIDER`:

| Provider | API | Default model |
|---|---|---|
| `openai` | `POST /v1/chat/completions` | `gpt-4o-mini` |
| `ollama` | `POST /api/chat` | `llama3.1` |
| `vllm` | OpenAI-compatible `/v1/chat/completions` | `Meta-Llama-3.1-8B-Instruct` |

The client retries on transient errors, respects configurable timeouts, and tracks token usage per request.

## Environment variables

| Variable | Description |
|---|---|
| `REVIEW_ORCHESTRATOR_METRICS_PORT` | Prometheus metrics port |
| `LLM_PROVIDER` | `openai`, `ollama`, or `vllm` |
| `OPENAI_API_KEY` | Required for OpenAI provider |
| `OPENAI_MODEL` | Model name |
| `OLLAMA_BASE_URL` | Ollama API base URL |
| `VLLM_BASE_URL` | vLLM API base URL |
| `KAFKA_BROKERS` | Kafka broker addresses |
| `KAFKA_TOPIC_REVIEW_REQUESTED` | Subscribed topic |
| `KAFKA_TOPIC_REVIEW_COMPLETED` | Published topic |
| `KAFKA_TOPIC_ANALYTICS_EVENTS` | Analytics events topic |
| `REDIS_URL` | Redis URL for review cache write |
| `CACHE_TTL_SECONDS` | Cache TTL for review results |
