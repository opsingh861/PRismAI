import {
  createLlmClient,
  type AgentOutput,
  type DiffContext,
  type LlmClient,
  type ReviewIssue,
  type ReviewIssueSeverity,
  type ReviewTokenUsage
} from '@prismai/shared';

export type PerformanceCategory =
  | 'n_plus_one_query'
  | 'memory_leak'
  | 'quadratic_hotspot'
  | 'missing_pagination';

export type PerformanceImpact = 'low' | 'medium' | 'high' | 'critical';

export type PerformanceFinding = Omit<ReviewIssue, 'suggestion'> & {
  category: PerformanceCategory;
  performanceImpact: PerformanceImpact;
  suggestion: string;
};

export interface PerformanceAgentPayload {
  repositoryFullName: string;
  pullRequestNumber: number;
  summary: string;
  findings: PerformanceFinding[];
  model: string;
  tokenUsage: ReviewTokenUsage;
}

export interface PerformancePromptOptions {
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  stop?: readonly string[];
  maxFiles?: number;
  maxPatchCharacters?: number;
}

export interface PerformancePromptContext {
  diffContext: DiffContext;
  files: Array<{
    path: string;
    changeType: DiffContext['files'][number]['changeType'];
    additions: number;
    deletions: number;
    patch: string;
  }>;
}

export interface PerformanceAgentOptions {
  llmClient?: LlmClient;
  env?: NodeJS.ProcessEnv;
  agentName?: string;
  systemPrompt?: string;
  userPromptTemplate?: (context: PerformancePromptContext) => string;
  promptOptions?: PerformancePromptOptions;
  now?: () => Date;
}

interface RawPerformanceResult {
  summary?: string;
  findings?: unknown[];
}

interface ResolvedPromptOptions {
  temperature: number;
  topP: number;
  maxTokens: number;
  maxFiles: number;
  maxPatchCharacters: number;
  stop?: readonly string[];
}

const DEFAULT_AGENT_NAME = 'performance-agent';
const DEFAULT_MAX_FILES = 80;
const DEFAULT_MAX_PATCH_CHARACTERS = 4_000;
const DEFAULT_PROMPT_OPTIONS: ResolvedPromptOptions = {
  temperature: 0,
  topP: 1,
  maxTokens: 1_200,
  maxFiles: DEFAULT_MAX_FILES,
  maxPatchCharacters: DEFAULT_MAX_PATCH_CHARACTERS
};

const DEFAULT_SYSTEM_PROMPT = `You are PerformanceAgent, a static review specialist.
Detect only:
1) N+1 database query patterns
2) memory leaks (retained references, listeners/timers, unbounded caches)
3) O(n^2) or worse hotspots in changed code paths
4) missing pagination on list/query endpoints

Return ONLY valid JSON with this shape:
{
  "summary": "short summary",
  "findings": [
    {
      "path": "file path",
      "line": 10,
      "severity": "warning",
      "title": "short title",
      "message": "why this is a problem",
      "category": "n_plus_one_query",
      "performanceImpact": "high",
      "suggestedFix": "actionable fix"
    }
  ]
}

Rules:
- No markdown, no code fences, no extra keys.
- severity must be one of: info, warning, error.
- category must be one of: n_plus_one_query, memory_leak, quadratic_hotspot, missing_pagination.
- performanceImpact must be one of: low, medium, high, critical.
- Only include findings with clear evidence in the provided diff.
- suggestedFix must be specific and implementable.`;

const defaultUserPromptTemplate = (context: PerformancePromptContext): string =>
  [
    'Review this pull request diff for performance concerns only.',
    'Focus categories: n_plus_one_query, memory_leak, quadratic_hotspot, missing_pagination.',
    'If none are found, return {"summary":"No performance issues found","findings":[]}.',
    'Input:',
    JSON.stringify(
      {
        eventId: context.diffContext.eventId,
        repositoryFullName: context.diffContext.repositoryFullName,
        pullRequestNumber: context.diffContext.pullRequestNumber,
        baseSha: context.diffContext.baseSha,
        headSha: context.diffContext.headSha,
        files: context.files
      },
      null,
      2
    )
  ].join('\n');

const allowedSeverities = new Set<ReviewIssueSeverity>(['info', 'warning', 'error']);
const allowedCategories = new Set<PerformanceCategory>([
  'n_plus_one_query',
  'memory_leak',
  'quadratic_hotspot',
  'missing_pagination'
]);
const allowedImpacts = new Set<PerformanceImpact>(['low', 'medium', 'high', 'critical']);

export class PerformanceAgent {
  private readonly llmClient: LlmClient;
  private readonly agentName: string;
  private readonly systemPrompt: string;
  private readonly userPromptTemplate: (context: PerformancePromptContext) => string;
  private readonly promptOptions: ResolvedPromptOptions;
  private readonly now: () => Date;

  public constructor(options: PerformanceAgentOptions = {}) {
    this.llmClient = options.llmClient ?? createLlmClient({ env: options.env });
    this.agentName = options.agentName ?? DEFAULT_AGENT_NAME;
    this.systemPrompt = options.systemPrompt ?? DEFAULT_SYSTEM_PROMPT;
    this.userPromptTemplate = options.userPromptTemplate ?? defaultUserPromptTemplate;
    this.promptOptions = {
      ...DEFAULT_PROMPT_OPTIONS,
      ...options.promptOptions
    };
    this.now = options.now ?? (() => new Date());
  }

  public async run(diffContext: DiffContext): Promise<AgentOutput<PerformanceAgentPayload>> {
    const startedAt = this.now().toISOString();

    try {
      const promptContext = this.buildPromptContext(diffContext);
      const response = await this.llmClient.generate({
        messages: [
          { role: 'system', content: this.systemPrompt },
          { role: 'user', content: this.userPromptTemplate(promptContext) }
        ],
        temperature: this.promptOptions.temperature,
        topP: this.promptOptions.topP,
        maxTokens: this.promptOptions.maxTokens,
        stop: this.promptOptions.stop
      });
      const completedAt = this.now().toISOString();

      const parseResult = parsePerformanceResponse(response.text);
      const normalized = normalizeFindings(
        parseResult.result.findings ?? [],
        new Set(diffContext.files.map((file) => file.path))
      );

      const warnings = [...parseResult.warnings, ...normalized.warnings];
      const summary =
        parseResult.result.summary?.trim() ||
        (normalized.findings.length === 0
          ? 'No performance issues found'
          : `Detected ${normalized.findings.length} performance issue(s).`);

      return {
        stage: 'review',
        agent: this.agentName,
        status: warnings.length > 0 ? 'partial' : 'success',
        eventId: diffContext.eventId,
        startedAt,
        completedAt,
        warnings: warnings.length > 0 ? warnings : undefined,
        payload: {
          repositoryFullName: diffContext.repositoryFullName,
          pullRequestNumber: diffContext.pullRequestNumber,
          summary,
          findings: normalized.findings,
          model: response.model,
          tokenUsage: mapTokenUsage(response.usage)
        }
      };
    } catch (error) {
      return {
        stage: 'review',
        agent: this.agentName,
        status: 'failed',
        eventId: diffContext.eventId,
        startedAt,
        completedAt: this.now().toISOString(),
        errorMessage: error instanceof Error ? error.message : String(error),
        payload: {
          repositoryFullName: diffContext.repositoryFullName,
          pullRequestNumber: diffContext.pullRequestNumber,
          summary: 'Performance analysis failed.',
          findings: [],
          model: 'unknown',
          tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
        }
      };
    }
  }

  private buildPromptContext(diffContext: DiffContext): PerformancePromptContext {
    const files = diffContext.files
      .slice(0, this.promptOptions.maxFiles)
      .map((file) => ({
        path: file.path,
        changeType: file.changeType,
        additions: file.additions,
        deletions: file.deletions,
        patch: truncate(file.patch ?? '', this.promptOptions.maxPatchCharacters)
      }));

    return { diffContext, files };
  }
}

export const createPerformanceAgent = (options: PerformanceAgentOptions = {}): PerformanceAgent =>
  new PerformanceAgent(options);

const mapTokenUsage = (usage: { promptTokens: number; completionTokens: number; totalTokens: number }): ReviewTokenUsage => ({
  promptTokens: usage.promptTokens,
  completionTokens: usage.completionTokens,
  totalTokens: usage.totalTokens
});

const parsePerformanceResponse = (responseText: string): { result: RawPerformanceResult; warnings: string[] } => {
  const warnings: string[] = [];
  const trimmed = responseText.trim();
  if (trimmed.length === 0) {
    warnings.push('LLM response was empty.');
    return { result: { summary: 'No performance issues found', findings: [] }, warnings };
  }

  const jsonPayload = extractJsonObject(trimmed);
  if (jsonPayload === undefined) {
    warnings.push('LLM response did not contain valid JSON; returning no findings.');
    return { result: { summary: 'No performance issues found', findings: [] }, warnings };
  }

  const parsed = safeJsonParse(jsonPayload);
  if (!isRecord(parsed)) {
    warnings.push('LLM JSON response had invalid shape; returning no findings.');
    return { result: { summary: 'No performance issues found', findings: [] }, warnings };
  }

  return {
    result: {
      summary: typeof parsed.summary === 'string' ? parsed.summary : undefined,
      findings: Array.isArray(parsed.findings) ? parsed.findings : []
    },
    warnings
  };
};

const normalizeFindings = (
  findings: unknown[],
  allowedPaths: ReadonlySet<string>
): { findings: PerformanceFinding[]; warnings: string[] } => {
  const warnings: string[] = [];
  const normalized: PerformanceFinding[] = [];

  findings.forEach((finding, index) => {
    if (!isRecord(finding)) {
      warnings.push(`Skipped finding at index ${index}: item is not an object.`);
      return;
    }

    const path = asString(finding.path);
    const title = asString(finding.title);
    const message = asString(finding.message);
    const suggestion = asString(finding.suggestedFix) ?? asString(finding.suggestion);
    const category = asString(finding.category);
    const severity = asString(finding.severity);
    const performanceImpact = asString(finding.performanceImpact);

    if (!path || !title || !message || !suggestion || !category) {
      warnings.push(`Skipped finding at index ${index}: missing required fields.`);
      return;
    }
    if (!allowedCategories.has(category as PerformanceCategory)) {
      warnings.push(`Skipped finding at index ${index}: invalid category "${category}".`);
      return;
    }
    if (!allowedPaths.has(path)) {
      warnings.push(`Skipped finding at index ${index}: path "${path}" is outside changed files.`);
      return;
    }
    if (!allowedSeverities.has((severity ?? 'warning') as ReviewIssueSeverity)) {
      warnings.push(`Skipped finding at index ${index}: invalid severity "${severity ?? ''}".`);
      return;
    }
    if (!allowedImpacts.has((performanceImpact ?? 'medium') as PerformanceImpact)) {
      warnings.push(
        `Skipped finding at index ${index}: invalid performanceImpact "${performanceImpact ?? ''}".`
      );
      return;
    }

    const normalizedFinding: PerformanceFinding = {
      path,
      severity: (severity ?? 'warning') as ReviewIssueSeverity,
      title,
      message,
      suggestion,
      category: category as PerformanceCategory,
      performanceImpact: (performanceImpact ?? 'medium') as PerformanceImpact
    };
    const line = asPositiveInteger(finding.line);
    if (line !== undefined) {
      normalizedFinding.line = line;
    }

    normalized.push(normalizedFinding);
  });

  normalized.sort((left, right) => {
    const pathCompare = left.path.localeCompare(right.path);
    if (pathCompare !== 0) {
      return pathCompare;
    }
    const lineCompare = (left.line ?? 0) - (right.line ?? 0);
    if (lineCompare !== 0) {
      return lineCompare;
    }
    return left.title.localeCompare(right.title);
  });

  return { findings: normalized, warnings };
};

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;

const asPositiveInteger = (value: unknown): number | undefined => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    return undefined;
  }
  return value;
};

const truncate = (value: string, maxLength: number): string => {
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, maxLength)}\n...[truncated]`;
};

const extractJsonObject = (value: string): string | undefined => {
  const firstBrace = value.indexOf('{');
  const lastBrace = value.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace < firstBrace) {
    return undefined;
  }
  return value.slice(firstBrace, lastBrace + 1);
};

const safeJsonParse = (value: string): unknown => {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
