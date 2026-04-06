import type { AgentOutput, ReviewDecision, ReviewIssue, ReviewIssueSeverity, ReviewResult } from '@prismai/shared';

export type SummarizerSource = 'security' | 'performance' | 'code_quality' | 'unknown';

export interface RankedFinding extends ReviewIssue {
  source: SummarizerSource;
  confidence: number;
  impact: number;
  fingerprint: string;
}

export interface SummarizerAgentInput {
  reviewId: string;
  eventId: string;
  repositoryFullName: string;
  pullRequestNumber: number;
  agentOutputs: readonly AgentOutput<unknown>[];
}

export interface SummarizerAgentPayload {
  reviewResult: ReviewResult;
  markdownSummary: string;
  findings: RankedFinding[];
  inputFindingCount: number;
  dedupedFindingCount: number;
}

export interface SummarizerAgentOptions {
  agentName?: string;
  model?: string;
  maxSummaryFindings?: number;
  now?: () => Date;
}

const DEFAULT_AGENT_NAME = 'summarizer-agent';
const DEFAULT_MODEL = 'summarizer-agent-v1';
const DEFAULT_MAX_SUMMARY_FINDINGS = 10;

const SEVERITY_WEIGHT: Record<ReviewIssueSeverity, number> = {
  error: 3,
  warning: 2,
  info: 1
};

const SOURCE_WEIGHT: Record<SummarizerSource, number> = {
  security: 4,
  performance: 3,
  code_quality: 2,
  unknown: 1
};

const PERFORMANCE_IMPACT_WEIGHT: Record<string, number> = {
  low: 0.35,
  medium: 0.6,
  high: 0.85,
  critical: 1
};

export class SummarizerAgent {
  private readonly agentName: string;
  private readonly model: string;
  private readonly maxSummaryFindings: number;
  private readonly now: () => Date;

  public constructor(options: SummarizerAgentOptions = {}) {
    this.agentName = options.agentName ?? DEFAULT_AGENT_NAME;
    this.model = options.model ?? DEFAULT_MODEL;
    this.maxSummaryFindings = options.maxSummaryFindings ?? DEFAULT_MAX_SUMMARY_FINDINGS;
    this.now = options.now ?? (() => new Date());
  }

  public async run(input: SummarizerAgentInput): Promise<AgentOutput<SummarizerAgentPayload>> {
    const startedAt = this.now().toISOString();

    try {
      const warnings: string[] = [];
      const normalized = flattenFindings(input.agentOutputs, warnings);
      const deduped = dedupeFindings(normalized.findings);
      const ranked = [...deduped].sort(compareRankedFindings);
      const decision = chooseDecision(ranked);
      const summary = buildTextSummary(ranked);
      const models = collectModels(input.agentOutputs);
      const createdAt = this.now().toISOString();
      const reviewResult: ReviewResult = {
        reviewId: input.reviewId,
        eventId: input.eventId,
        repositoryFullName: input.repositoryFullName,
        pullRequestNumber: input.pullRequestNumber,
        decision,
        summary,
        issues: ranked.map(({ path, line, severity, title, message, suggestion }) => {
          const issue: ReviewIssue = {
            path,
            severity,
            title,
            message
          };
          if (line !== undefined) {
            issue.line = line;
          }
          if (suggestion !== undefined) {
            issue.suggestion = suggestion;
          }
          return issue;
        }),
        model: models.length > 0 ? models.join(', ') : this.model,
        latencyMs: computeLatencyMs(input.agentOutputs, createdAt),
        createdAt
      };

      const markdownSummary = buildMarkdownSummary(
        reviewResult,
        ranked,
        normalized.findings.length,
        this.maxSummaryFindings
      );

      return {
        stage: 'review',
        agent: this.agentName,
        status: warnings.length > 0 ? 'partial' : 'success',
        eventId: input.eventId,
        payload: {
          reviewResult,
          markdownSummary,
          findings: ranked,
          inputFindingCount: normalized.findings.length,
          dedupedFindingCount: ranked.length
        },
        warnings: warnings.length > 0 ? warnings : undefined,
        startedAt,
        completedAt: createdAt
      };
    } catch (error) {
      const completedAt = this.now().toISOString();
      return {
        stage: 'review',
        agent: this.agentName,
        status: 'failed',
        eventId: input.eventId,
        payload: {
          reviewResult: {
            reviewId: input.reviewId,
            eventId: input.eventId,
            repositoryFullName: input.repositoryFullName,
            pullRequestNumber: input.pullRequestNumber,
            decision: 'comment',
            summary: 'Unable to summarize findings due to an internal error.',
            issues: [],
            model: this.model,
            latencyMs: 0,
            createdAt: completedAt
          },
          markdownSummary: '## Review summary\n- Decision: **comment**\n- No findings could be summarized.',
          findings: [],
          inputFindingCount: 0,
          dedupedFindingCount: 0
        },
        errorMessage: error instanceof Error ? error.message : String(error),
        startedAt,
        completedAt
      };
    }
  }
}

export const createSummarizerAgent = (options: SummarizerAgentOptions = {}): SummarizerAgent =>
  new SummarizerAgent(options);

const flattenFindings = (
  outputs: readonly AgentOutput<unknown>[],
  warnings: string[]
): { findings: RankedFinding[] } => {
  const findings: RankedFinding[] = [];
  for (const output of outputs) {
    if (output.status !== 'success') {
      warnings.push(`Input agent "${output.agent}" status was "${output.status}".`);
    }
    if (output.warnings?.length) {
      warnings.push(...output.warnings.map((warning) => `${output.agent}: ${warning}`));
    }

    const payload = asRecord(output.payload);
    const payloadFindings = Array.isArray(payload?.findings) ? payload.findings : [];
    for (const candidate of payloadFindings) {
      const normalized = normalizeFinding(candidate);
      if (normalized !== undefined) {
        findings.push(normalized);
      }
    }
  }
  return { findings };
};

const normalizeFinding = (value: unknown): RankedFinding | undefined => {
  const finding = asRecord(value);
  const path = asNonEmptyString(finding?.path);
  const title = asNonEmptyString(finding?.title);
  const message = asNonEmptyString(finding?.message);
  if (path === undefined || title === undefined || message === undefined) {
    return undefined;
  }

  const severity = normalizeSeverity(finding?.severity);
  const line = asPositiveInteger(finding?.line);
  const source = inferSource(finding);
  const suggestion =
    asNonEmptyString(finding?.suggestion) ??
    asNonEmptyString(finding?.actionableMessage) ??
    asNonEmptyString(finding?.remediation);
  const confidence = normalizeConfidence(finding, source);
  const impact = normalizeImpact(finding, source, severity, confidence);
  const fingerprint = buildFingerprint(path, line, title, message);

  const normalized: RankedFinding = {
    path,
    severity,
    title,
    message,
    source,
    confidence,
    impact,
    fingerprint
  };
  if (line !== undefined) {
    normalized.line = line;
  }
  if (suggestion !== undefined) {
    normalized.suggestion = suggestion;
  }
  return normalized;
};

const inferSource = (finding: Record<string, unknown> | undefined): SummarizerSource => {
  if (finding === undefined) {
    return 'unknown';
  }
  if (typeof finding.riskScore === 'number' || typeof finding.owaspCategory === 'string') {
    return 'security';
  }
  if (typeof finding.performanceImpact === 'string') {
    return 'performance';
  }
  if (typeof finding.confidence === 'number' || typeof finding.actionableMessage === 'string') {
    return 'code_quality';
  }
  return 'unknown';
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

const normalizeConfidence = (finding: Record<string, unknown> | undefined, source: SummarizerSource): number => {
  const explicitConfidence = normalizeNumericConfidence(finding?.confidence);
  if (explicitConfidence !== undefined) {
    return explicitConfidence;
  }
  const riskScoreConfidence = normalizeNumericConfidence(finding?.riskScore);
  if (riskScoreConfidence !== undefined) {
    return riskScoreConfidence;
  }
  if (source === 'performance') {
    return normalizePerformanceImpact(asNonEmptyString(finding?.performanceImpact)) ?? 0.7;
  }
  if (source === 'security') {
    return 0.8;
  }
  if (source === 'code_quality') {
    return 0.65;
  }
  return 0.6;
};

const normalizeImpact = (
  finding: Record<string, unknown> | undefined,
  source: SummarizerSource,
  severity: ReviewIssueSeverity,
  confidence: number
): number => {
  const riskScore = normalizeNumericConfidence(finding?.riskScore);
  if (riskScore !== undefined) {
    return riskScore;
  }

  if (source === 'performance') {
    return normalizePerformanceImpact(asNonEmptyString(finding?.performanceImpact)) ?? confidence;
  }

  const baseline = severity === 'error' ? 0.9 : severity === 'warning' ? 0.65 : 0.4;
  return clampUnit(Math.max(baseline, confidence));
};

const normalizePerformanceImpact = (value: string | undefined): number | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const normalized = PERFORMANCE_IMPACT_WEIGHT[value.toLowerCase()];
  return normalized ?? undefined;
};

const normalizeNumericConfidence = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return clampUnit(value > 1 ? value / 100 : value);
  }
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed)) {
      return clampUnit(parsed > 1 ? parsed / 100 : parsed);
    }
  }
  return undefined;
};

const clampUnit = (value: number): number => Math.max(0, Math.min(1, Number(value.toFixed(2))));

const dedupeFindings = (findings: readonly RankedFinding[]): RankedFinding[] => {
  const deduped = new Map<string, RankedFinding>();
  for (const finding of findings) {
    const current = deduped.get(finding.fingerprint);
    if (current === undefined || compareRankedFindings(finding, current) < 0) {
      deduped.set(finding.fingerprint, finding);
    }
  }
  return [...deduped.values()];
};

const compareRankedFindings = (left: RankedFinding, right: RankedFinding): number => {
  const severityCompare = SEVERITY_WEIGHT[right.severity] - SEVERITY_WEIGHT[left.severity];
  if (severityCompare !== 0) {
    return severityCompare;
  }

  const confidenceCompare = right.confidence - left.confidence;
  if (confidenceCompare !== 0) {
    return confidenceCompare;
  }

  const impactCompare = right.impact - left.impact;
  if (impactCompare !== 0) {
    return impactCompare;
  }

  const sourceCompare = SOURCE_WEIGHT[right.source] - SOURCE_WEIGHT[left.source];
  if (sourceCompare !== 0) {
    return sourceCompare;
  }

  const pathCompare = left.path.localeCompare(right.path);
  if (pathCompare !== 0) {
    return pathCompare;
  }

  const lineCompare = (left.line ?? Number.MAX_SAFE_INTEGER) - (right.line ?? Number.MAX_SAFE_INTEGER);
  if (lineCompare !== 0) {
    return lineCompare;
  }

  const titleCompare = left.title.localeCompare(right.title);
  if (titleCompare !== 0) {
    return titleCompare;
  }

  return left.message.localeCompare(right.message);
};

const chooseDecision = (findings: readonly RankedFinding[]): ReviewDecision => {
  if (findings.some((finding) => finding.severity === 'error')) {
    return 'request_changes';
  }
  if (findings.some((finding) => finding.severity === 'warning')) {
    return 'comment';
  }
  return 'approve';
};

const buildTextSummary = (findings: readonly RankedFinding[]): string => {
  if (findings.length === 0) {
    return 'No actionable quality, security, or performance issues detected.';
  }
  const bySeverity = countBySeverity(findings);
  return `Ranked ${String(findings.length)} unique finding(s): ${String(bySeverity.error)} error, ${String(bySeverity.warning)} warning, ${String(bySeverity.info)} info.`;
};

const buildMarkdownSummary = (
  reviewResult: ReviewResult,
  findings: readonly RankedFinding[],
  inputFindingCount: number,
  maxSummaryFindings: number
): string => {
  const severityCounts = countBySeverity(findings);
  const dedupedCount = findings.length;
  const top = findings.slice(0, Math.max(0, maxSummaryFindings));

  const lines: string[] = [
    '## Review summary',
    `- Decision: **${reviewResult.decision}**`,
    `- Findings: **${String(dedupedCount)} unique** from ${String(inputFindingCount)} reported`,
    `- Severity: ${String(severityCounts.error)} error, ${String(severityCounts.warning)} warning, ${String(severityCounts.info)} info`
  ];

  if (top.length === 0) {
    lines.push('', 'No actionable findings detected.');
    return lines.join('\n');
  }

  lines.push('', '### Top findings');
  top.forEach((finding, index) => {
    const location = finding.line !== undefined ? `${finding.path}:${String(finding.line)}` : finding.path;
    lines.push(
      `${String(index + 1)}. **[${finding.severity}]** \`${location}\` ${finding.title} _(${finding.source}, confidence ${finding.confidence.toFixed(2)}, impact ${finding.impact.toFixed(2)})_`
    );
    lines.push(`   - ${finding.message}`);
    if (finding.suggestion) {
      lines.push(`   - Suggested fix: ${finding.suggestion}`);
    }
  });

  return lines.join('\n');
};

const countBySeverity = (findings: readonly RankedFinding[]): Record<ReviewIssueSeverity, number> => {
  const counts: Record<ReviewIssueSeverity, number> = {
    error: 0,
    warning: 0,
    info: 0
  };
  for (const finding of findings) {
    counts[finding.severity] += 1;
  }
  return counts;
};

const collectModels = (outputs: readonly AgentOutput<unknown>[]): string[] => {
  const models = new Set<string>();
  for (const output of outputs) {
    const payload = asRecord(output.payload);
    const model = asNonEmptyString(payload?.model);
    if (model !== undefined) {
      models.add(model);
    }
  }
  return [...models].sort((a, b) => a.localeCompare(b));
};

const computeLatencyMs = (outputs: readonly AgentOutput<unknown>[], fallbackCompletedAt: string): number => {
  const timestamps = outputs.flatMap((output) => [toEpochMs(output.startedAt), toEpochMs(output.completedAt)]);
  const valid = timestamps.filter((value): value is number => value !== undefined);
  if (valid.length === 0) {
    return 0;
  }
  const min = Math.min(...valid);
  const max = Math.max(...valid, toEpochMs(fallbackCompletedAt) ?? min);
  return Math.max(0, max - min);
};

const toEpochMs = (value: string): number | undefined => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const buildFingerprint = (path: string, line: number | undefined, title: string, message: string): string =>
  [normalizeIdentityText(path), String(line ?? 0), normalizeIdentityText(title), normalizeIdentityText(message)].join(
    '|'
  );

const normalizeIdentityText = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;

const asNonEmptyString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const asPositiveInteger = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
