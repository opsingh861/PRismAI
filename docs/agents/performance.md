# Performance Agent

The **PerformanceAgent** uses an LLM to detect performance anti-patterns in changed code, with a focus on the four most impactful categories in modern web services.

## Focus areas

| Category | Description |
|---|---|
| `n_plus_one_query` | Database or API calls inside loops that should be batched |
| `memory_leak` | Event listeners, timers, or closures that prevent garbage collection |
| `quadratic_hotspot` | O(n²) algorithms or nested iterations on unbounded inputs |
| `missing_pagination` | Fetching or rendering entire datasets without limits/offsets |

## Prompt design

The agent uses `temperature=0` and `topP=1` for maximum determinism. The system prompt:

- Focuses analysis on **changed lines only** (max 80 files, 4,000 patch chars)
- Requires findings to cite specific paths, line numbers, and impact estimates
- Asks for concrete `suggestion` text for each finding

## Output schema

```ts
interface PerformanceFinding {
  path: string;
  line?: number;
  severity: 'info' | 'warning' | 'error';
  title: string;
  message: string;
  suggestion: string;
  category: 'n_plus_one_query' | 'memory_leak' | 'quadratic_hotspot' | 'missing_pagination';
  performanceImpact: 'low' | 'medium' | 'high' | 'critical';
}

interface PerformanceAgentPayload {
  repositoryFullName: string;
  pullRequestNumber: number;
  summary: string;
  findings: PerformanceFinding[];
  model: string;
  tokenUsage: { promptTokens: number; completionTokens: number; totalTokens: number };
}
```

## Validation behavior

After receiving the LLM response, the agent:

1. Extracts the first JSON object (handles markdown-fenced output)
2. Drops findings with:
   - Paths not in the changed files
   - Invalid `category` (not one of the four supported values)
   - Invalid `severity` or `performanceImpact`
3. Sorts validated findings by `path`, then `line`, then `title`
4. Sets `status: "partial"` if any findings were dropped

## Status model

| Status | Condition |
|---|---|
| `success` | All findings passed validation |
| `partial` | One or more findings were discarded |
| `failed` | LLM error; returns empty findings and zeroed token usage |

## Configuration

```ts
interface PerformanceAgentOptions {
  maxFiles?: number;            // Default: 80
  maxPatchCharacters?: number;  // Default: 4000
  temperature?: number;         // Default: 0
}
```
