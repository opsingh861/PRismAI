import type {
  AgentOutput,
  DiffContext,
  DiffFile,
  LlmClient,
  LlmPrompt,
  ReviewIssueSeverity
} from '@prismai/shared';
import { createLlmClient } from '@prismai/shared';

export type CodeQualityCategory = 'naming' | 'complexity' | 'dry' | 'anti-pattern' | 'dead-code';

export interface CodeQualityFinding {
  path: string;
  line?: number;
  category: CodeQualityCategory;
  severity: ReviewIssueSeverity;
  confidence: number;
  title: string;
  message: string;
  actionableMessage: string;
  evidence?: string;
}

export interface CodeQualityPayload {
  summary: string;
  findings: CodeQualityFinding[];
  model: string;
}

export interface CodeQualityAgentOptions {
  llmClient?: LlmClient;
  env?: NodeJS.ProcessEnv;
  agentName?: string;
  now?: () => Date;
  maxFiles?: number;
  maxPatchCharsPerFile?: number;
}

export interface CodeQualityAgent {
  run(diff: DiffContext): Promise<AgentOutput<CodeQualityPayload>>;
  review(diff: DiffContext): Promise<AgentOutput<CodeQualityPayload>>;
}

interface LlmCodeQualityResponse {
  summary?: unknown;
  findings?: unknown;
}

interface LlmCodeQualityFinding {
  path?: unknown;
  line?: unknown;
  category?: unknown;
  severity?: unknown;
  confidence?: unknown;
  title?: unknown;
  message?: unknown;
  actionableMessage?: unknown;
  recommendation?: unknown;
  evidence?: unknown;
}

const DEFAULT_CODE_QUALITY_AGENT_NAME = 'code-quality-agent';
const DEFAULT_MAX_FILES = 25;
const DEFAULT_MAX_PATCH_CHARS_PER_FILE = 2_000;
const DEFAULT_MODEL_NAME = 'unknown';

const PROMPT_CONFIG: Pick<LlmPrompt, 'temperature' | 'topP' | 'maxTokens'> = {
  temperature: 0,
  topP: 1,
  maxTokens: 1_200
};

const SYSTEM_PROMPT = `You are CodeQualityAgent.
Review only the provided diff for code quality concerns.
Focus on naming, complexity, DRY violations, anti-patterns, and dead code signals.
Return JSON only with this exact shape:
{
  "summary": "string",
  "findings": [
    {
      "path": "string",
      "line": 1,
      "category": "naming|complexity|dry|anti-pattern|dead-code",
      "severity": "info|warning|error",
      "confidence": 0.0,
      "title": "string",
      "message": "string",
      "actionableMessage": "string",
      "evidence": "string"
    }
  ]
}
Rules:
- Do not include findings outside changed files.
- Keep confidence in [0,1].
- Each actionableMessage must be specific and implementable.
- If no issues, return an empty findings array with a brief summary.`;

export const createCodeQualityAgent = (options: CodeQualityAgentOptions = {}): CodeQualityAgent => {
  const llmClient = options.llmClient ?? createLlmClient({ env: options.env });
  const agentName = options.agentName ?? DEFAULT_CODE_QUALITY_AGENT_NAME;
  const now = options.now ?? (() => new Date());
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const maxPatchCharsPerFile = options.maxPatchCharsPerFile ?? DEFAULT_MAX_PATCH_CHARS_PER_FILE;

  const run = async (diff: DiffContext): Promise<AgentOutput<CodeQualityPayload>> => {
      const startedAt = now();
      const prompt = buildCodeQualityPrompt(diff, { maxFiles, maxPatchCharsPerFile });

      try {
        const response = await llmClient.generate({
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: prompt }
          ],
          ...PROMPT_CONFIG
        });

        const parsed = parseLlmCodeQualityResponse(response.text, diff.files);
        const completedAt = now();

        const output: AgentOutput<CodeQualityPayload> = {
          stage: 'review',
          agent: agentName,
          status: parsed.warnings.length > 0 ? 'partial' : 'success',
          eventId: diff.eventId,
          payload: {
            summary: parsed.summary,
            findings: parsed.findings,
            model: response.model
          },
          startedAt: startedAt.toISOString(),
          completedAt: completedAt.toISOString()
        };

        if (parsed.warnings.length > 0) {
          output.warnings = parsed.warnings;
        }

        return output;
      } catch (error) {
        const completedAt = now();
        return {
          stage: 'review',
          agent: agentName,
          status: 'failed',
          eventId: diff.eventId,
          payload: {
            summary: 'Code quality analysis failed.',
            findings: [],
            model: DEFAULT_MODEL_NAME
          },
          errorMessage: error instanceof Error ? error.message : String(error),
          startedAt: startedAt.toISOString(),
          completedAt: completedAt.toISOString()
        };
      }
  };

  return { run, review: run };
};

export const buildCodeQualityPrompt = (
  diff: DiffContext,
  limits: { maxFiles: number; maxPatchCharsPerFile: number }
): string => {
  const files = [...diff.files]
    .sort((a, b) => a.path.localeCompare(b.path))
    .slice(0, limits.maxFiles)
    .map((file) => serializeDiffFile(file, limits.maxPatchCharsPerFile))
    .join('\n\n');

  return [
    `repository: ${diff.repositoryFullName}`,
    `pullRequestNumber: ${String(diff.pullRequestNumber)}`,
    `baseSha: ${diff.baseSha}`,
    `headSha: ${diff.headSha}`,
    'changedFiles:',
    files.length > 0 ? files : '(none)'
  ].join('\n');
};

const serializeDiffFile = (file: DiffFile, maxPatchCharsPerFile: number): string => {
  const patch = (file.patch ?? '').slice(0, maxPatchCharsPerFile);
  return [
    `- path: ${file.path}`,
    `  changeType: ${file.changeType}`,
    `  additions: ${String(file.additions)}`,
    `  deletions: ${String(file.deletions)}`,
    '  patch: |',
    ...toIndentedLines(patch, 4)
  ].join('\n');
};

const toIndentedLines = (value: string, spaces: number): string[] => {
  if (value.length === 0) {
    return [' '.repeat(spaces) + '(empty)'];
  }

  return value.split('\n').map((line) => ' '.repeat(spaces) + line);
};

const parseLlmCodeQualityResponse = (
  text: string,
  files: readonly DiffFile[]
): { summary: string; findings: CodeQualityFinding[]; warnings: string[] } => {
  const warnings: string[] = [];
  const parsed = parseJsonObject(text);

  if (parsed === undefined) {
    return {
      summary: 'Unable to parse code quality findings from model output.',
      findings: [],
      warnings: ['Model response was not valid JSON.']
    };
  }

  const typed: LlmCodeQualityResponse = parsed;
  const summary = typeof typed.summary === 'string' ? typed.summary.trim() : '';
  const findingsInput = Array.isArray(typed.findings) ? typed.findings : [];
  const allowedPaths = new Set(files.map((file) => file.path));
  const findings: CodeQualityFinding[] = [];

  for (const candidate of findingsInput) {
    const normalized = normalizeFinding(candidate as LlmCodeQualityFinding, allowedPaths);
    if (normalized !== undefined) {
      findings.push(normalized);
    }
  }

  if (findings.length !== findingsInput.length) {
    warnings.push('Some findings were discarded due to invalid schema or unknown file path.');
  }

  return {
    summary: summary.length > 0 ? summary : buildFallbackSummary(findings),
    findings,
    warnings
  };
};

const normalizeFinding = (
  finding: LlmCodeQualityFinding,
  allowedPaths: ReadonlySet<string>
): CodeQualityFinding | undefined => {
  const path = typeof finding.path === 'string' ? finding.path : undefined;
  if (path === undefined || !allowedPaths.has(path)) {
    return undefined;
  }

  const category = normalizeCategory(finding.category);
  const severity = normalizeSeverity(finding.severity);
  const confidence = normalizeConfidence(finding.confidence);
  const title = normalizeNonEmptyString(finding.title, 'Code quality issue');
  const message = normalizeNonEmptyString(finding.message, 'Potential code quality issue detected.');
  const actionableMessage = normalizeNonEmptyString(
    finding.actionableMessage ?? finding.recommendation,
    'Refactor this section to resolve the reported code quality issue.'
  );
  const line = normalizePositiveInteger(finding.line);
  const evidence = normalizeOptionalString(finding.evidence);

  const normalized: CodeQualityFinding = {
    path,
    category,
    severity,
    confidence,
    title,
    message,
    actionableMessage
  };

  if (line !== undefined) {
    normalized.line = line;
  }

  if (evidence !== undefined) {
    normalized.evidence = evidence;
  }

  return normalized;
};

const normalizeCategory = (value: unknown): CodeQualityCategory => {
  if (value === 'naming' || value === 'complexity' || value === 'dry' || value === 'anti-pattern') {
    return value;
  }
  if (value === 'dead-code') {
    return value;
  }
  return 'anti-pattern';
};

const normalizeSeverity = (value: unknown): ReviewIssueSeverity => {
  if (value === 'error' || value === 'warning' || value === 'info') {
    return value;
  }
  if (value === 'critical' || value === 'high') {
    return 'error';
  }
  if (value === 'medium') {
    return 'warning';
  }
  return 'info';
};

const normalizeConfidence = (value: unknown): number => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return clampConfidence(value);
  }

  if (typeof value === 'string') {
    const asNumber = Number.parseFloat(value);
    if (Number.isFinite(asNumber)) {
      return clampConfidence(asNumber > 1 ? asNumber / 100 : asNumber);
    }
  }

  return 0.6;
};

const clampConfidence = (value: number): number => {
  if (value < 0) {
    return 0;
  }
  if (value > 1) {
    return 1;
  }
  return Math.round(value * 100) / 100;
};

const normalizeNonEmptyString = (value: unknown, fallback: string): string => {
  if (typeof value !== 'string') {
    return fallback;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
};

const normalizeOptionalString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const normalizePositiveInteger = (value: unknown): number | undefined => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    return undefined;
  }
  return value;
};

const parseJsonObject = (value: string): Record<string, unknown> | undefined => {
  const normalized = unwrapMarkdownJsonFence(value.trim());
  try {
    const parsed: unknown = JSON.parse(normalized);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return undefined;
  } catch {
    return undefined;
  }
};

const unwrapMarkdownJsonFence = (value: string): string => {
  const fenced = value.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced?.[1] ?? value;
};

const buildFallbackSummary = (findings: readonly CodeQualityFinding[]): string => {
  if (findings.length === 0) {
    return 'No major code quality concerns detected in changed files.';
  }
  return `Detected ${String(findings.length)} code quality issue(s) in changed files.`;
};

