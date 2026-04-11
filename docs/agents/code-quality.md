# Code Quality Agent

The **CodeQualityAgent** uses an LLM to identify structural code quality issues in the changed files of a pull request.

## Focus areas

| Category | Description |
|---|---|
| `naming` | Unclear, inconsistent, or misleading variable, function, and class names |
| `complexity` | Overly complex functions, deeply nested logic, high cyclomatic complexity |
| `dry` | Duplicated logic that should be extracted into a reusable abstraction |
| `anti-pattern` | Well-known anti-patterns (e.g., God Object, callback hell, magic numbers) |
| `dead-code` | Unreachable branches, unused variables, commented-out blocks |

## Prompt design

The agent sends a structured JSON prompt with `temperature=0` and explicit schema requirements. The system prompt:

- Limits analysis to **changed files only** (max 25 files, 2,000 patch characters per file)
- Requires findings to reference specific paths and line numbers from the diff
- Enforces a strict JSON output schema — no narrative prose

## Output schema

```ts
interface CodeQualityFinding {
  path: string;                  // Must be in the set of changed files
  line?: number;                 // Line number in the diff
  category: 'naming' | 'complexity' | 'dry' | 'anti-pattern' | 'dead-code';
  severity: 'info' | 'warning' | 'error';
  confidence: number;            // [0, 1]
  title: string;
  message: string;
  actionableMessage: string;     // Concise fix instruction
  evidence?: string;             // Relevant code snippet
}

interface CodeQualityPayload {
  summary: string;
  findings: CodeQualityFinding[];
  model: string;
}
```

## Validation and normalization

Before findings are accepted, the agent validates:

- **Path check**: finding path must exist in `diff.files`
- **Severity normalization**: `critical`/`high` → `error`; `medium` → `warning`; `low`/`info` → `info`
- **Confidence normalization**: accepts `[0,1]` floats or percentage-like strings (e.g., `"85"` → `0.85`)
- **Schema completeness**: findings missing required fields are discarded

Discarded findings generate log warnings and set the output `status` to `"partial"`.

## Status model

| Status | Condition |
|---|---|
| `success` | All findings passed validation |
| `partial` | One or more findings were discarded |
| `failed` | LLM threw an error; findings array is empty |

## Configuration

```ts
interface CodeQualityAgentOptions {
  maxFiles?: number;            // Max files per prompt (default: 25)
  maxPatchCharsPerFile?: number; // Max patch chars per file (default: 2000)
  temperature?: number;         // LLM temperature (default: 0)
}
```

## Token usage tracking

The agent records `promptTokens`, `completionTokens`, and `totalTokens` from the LLM response and includes them in the `AgentOutput` metadata for cost tracking.
