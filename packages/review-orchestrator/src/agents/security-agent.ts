import { createLlmClient, type AgentOutput, type DiffContext, type LlmClient, type ReviewIssueSeverity } from '@prismai/shared';

export type SecurityFindingCategory = 'owasp' | 'secret' | 'injection' | 'cve_hint';

export interface SecurityFinding {
  path: string;
  line?: number;
  severity: ReviewIssueSeverity;
  title: string;
  message: string;
  suggestion?: string;
  category: SecurityFindingCategory;
  owaspCategory?: string;
  riskScore: number;
  rationale: string;
  remediation: string;
  evidence: string;
  source: 'heuristic' | 'llm';
}

export interface SecurityAgentPayload {
  findings: SecurityFinding[];
  thresholds: {
    minRiskScore: number;
    maxFindings: number;
  };
  promptVersion: string;
}

export interface SecurityAgentThresholds {
  minRiskScore?: number;
  maxFindings?: number;
  maxPatchLinesForLlm?: number;
}

export interface SecurityAgentPrompts {
  promptVersion?: string;
  systemPrompt?: string;
  userPromptPreamble?: string;
}

export interface SecurityAgentOptions {
  llmClient?: LlmClient;
  env?: NodeJS.ProcessEnv;
  includeLlmAnalysis?: boolean;
  thresholds?: SecurityAgentThresholds;
  prompts?: SecurityAgentPrompts;
}

export interface SecurityAgent {
  run(context: DiffContext): Promise<AgentOutput<SecurityAgentPayload>>;
}

interface PatchLine {
  line: number;
  content: string;
}

interface SecurityRule {
  id: string;
  title: string;
  category: SecurityFindingCategory;
  severity: ReviewIssueSeverity;
  riskScore: number;
  owaspCategory?: string;
  pattern: RegExp;
  rationale: string;
  remediation: string;
}

interface LlmFindingResponse {
  findings?: Array<{
    path?: string;
    line?: number;
    category?: SecurityFindingCategory;
    severity?: ReviewIssueSeverity;
    title?: string;
    rationale?: string;
    remediation?: string;
    riskScore?: number;
    owaspCategory?: string;
  }>;
}

const DEFAULT_MIN_RISK_SCORE = 0.65;
const DEFAULT_MAX_FINDINGS = 25;
const DEFAULT_MAX_PATCH_LINES_FOR_LLM = 250;
const DEFAULT_PROMPT_VERSION = 'security-agent-v1';
const DEFAULT_SYSTEM_PROMPT =
  'You are a deterministic application security reviewer. Return only valid JSON.';
const DEFAULT_USER_PROMPT_PREAMBLE =
  'Analyze the supplied diff snippets for OWASP Top 10 risks, secret exposure, injection issues, and dependency CVE hints.';

const SEVERITY_RANK: Record<ReviewIssueSeverity, number> = {
  error: 3,
  warning: 2,
  info: 1
};

const SECURITY_RULES: readonly SecurityRule[] = [
  {
    id: 'hardcoded-secret-assignment',
    title: 'Possible hardcoded credential',
    category: 'secret',
    severity: 'error',
    riskScore: 0.95,
    owaspCategory: 'A02:2021 Cryptographic Failures',
    pattern:
      /\b(api[_-]?key|access[_-]?token|secret|password|passwd|client[_-]?secret)\b[^=\n]*=\s*['"`][^'"`\s]{8,}['"`]/i,
    rationale: 'Hardcoded credentials can be leaked through source control and reused by attackers.',
    remediation:
      'Move secrets to a secure secret manager or environment variable and rotate any exposed credentials.'
  },
  {
    id: 'pem-private-key',
    title: 'Private key material in code',
    category: 'secret',
    severity: 'error',
    riskScore: 0.99,
    owaspCategory: 'A02:2021 Cryptographic Failures',
    pattern: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    rationale: 'Embedded private keys grant direct unauthorized access if repository data is exposed.',
    remediation: 'Remove the key from code, rotate it immediately, and load key material from secure storage.'
  },
  {
    id: 'sql-string-concat',
    title: 'Potential SQL injection via string concatenation',
    category: 'injection',
    severity: 'error',
    riskScore: 0.9,
    owaspCategory: 'A03:2021 Injection',
    pattern:
      /\b(select|insert|update|delete)\b[\s\S]{0,80}(?:\+|\$\{)|(?:query|execute)\s*\([\s\S]{0,80}(?:\+|\$\{)/i,
    rationale: 'Constructing SQL with untrusted input can allow attackers to alter queries.',
    remediation: 'Use parameterized queries or prepared statements and validate inputs before execution.'
  },
  {
    id: 'command-injection',
    title: 'Potential command injection sink',
    category: 'injection',
    severity: 'error',
    riskScore: 0.92,
    owaspCategory: 'A03:2021 Injection',
    pattern:
      /\b(child_process\.)?(exec|execSync|spawn|spawnSync)\s*\([\s\S]{0,120}(?:\+|\$\{)/i,
    rationale: 'Shell command composition with dynamic input can permit command execution by attackers.',
    remediation:
      'Avoid shell interpolation, pass sanitized arguments as arrays, and use allow-lists for commands.'
  },
  {
    id: 'xss-dom-sink',
    title: 'Potential XSS DOM sink introduced',
    category: 'owasp',
    severity: 'warning',
    riskScore: 0.78,
    owaspCategory: 'A03:2021 Injection',
    pattern: /\b(innerHTML\s*=|dangerouslySetInnerHTML\s*=)/i,
    rationale: 'Rendering unsanitized HTML can allow script execution in user sessions.',
    remediation: 'Sanitize untrusted HTML or render plain text using escaping-safe frameworks/APIs.'
  },
  {
    id: 'weak-crypto',
    title: 'Weak cryptographic algorithm usage',
    category: 'owasp',
    severity: 'warning',
    riskScore: 0.74,
    owaspCategory: 'A02:2021 Cryptographic Failures',
    pattern: /\b(md5|sha1)\b/i,
    rationale: 'Weak hash algorithms are susceptible to collisions and do not meet modern security standards.',
    remediation: 'Use modern algorithms such as SHA-256, SHA-3, or Argon2/bcrypt depending on use case.'
  },
  {
    id: 'eval-usage',
    title: 'Dynamic code execution via eval/new Function',
    category: 'owasp',
    severity: 'error',
    riskScore: 0.88,
    owaspCategory: 'A03:2021 Injection',
    pattern: /\b(eval|new Function)\s*\(/,
    rationale: 'Dynamic code execution may allow arbitrary code paths from attacker-controlled input.',
    remediation: 'Replace with explicit logic or a constrained parser; never execute untrusted content.'
  }
];

const CVE_HINT_RULES: readonly SecurityRule[] = [
  {
    id: 'lodash-cve-hint',
    title: 'Dependency version may include known lodash vulnerabilities',
    category: 'cve_hint',
    severity: 'warning',
    riskScore: 0.7,
    owaspCategory: 'A06:2021 Vulnerable and Outdated Components',
    pattern: /"lodash"\s*:\s*"(?:\^|~)?4\.17\.(?:0|1|2|3|4|5|6|7|8|9|10|11|12|13|14|15|16|17|18|19|20)"/i,
    rationale: 'Older lodash versions are associated with published advisories affecting prototype handling.',
    remediation: 'Upgrade lodash to a patched version (>=4.17.21) and re-run dependency scanning.'
  },
  {
    id: 'axios-cve-hint',
    title: 'Dependency version may include known axios vulnerabilities',
    category: 'cve_hint',
    severity: 'warning',
    riskScore: 0.68,
    owaspCategory: 'A06:2021 Vulnerable and Outdated Components',
    pattern: /"axios"\s*:\s*"(?:\^|~)?0\.(?:1?\d|2[0-7])\./i,
    rationale: 'Legacy axios versions have multiple advisories across request handling and SSRF vectors.',
    remediation: 'Upgrade axios to a currently supported patched release and validate lockfile resolution.'
  }
];

export const createSecurityAgent = (options: SecurityAgentOptions = {}): SecurityAgent => {
  const thresholds = {
    minRiskScore: options.thresholds?.minRiskScore ?? DEFAULT_MIN_RISK_SCORE,
    maxFindings: options.thresholds?.maxFindings ?? DEFAULT_MAX_FINDINGS,
    maxPatchLinesForLlm: options.thresholds?.maxPatchLinesForLlm ?? DEFAULT_MAX_PATCH_LINES_FOR_LLM
  };
  const prompts = {
    promptVersion: options.prompts?.promptVersion ?? DEFAULT_PROMPT_VERSION,
    systemPrompt: options.prompts?.systemPrompt ?? DEFAULT_SYSTEM_PROMPT,
    userPromptPreamble: options.prompts?.userPromptPreamble ?? DEFAULT_USER_PROMPT_PREAMBLE
  };
  const includeLlmAnalysis = options.includeLlmAnalysis ?? true;

  return {
    async run(context: DiffContext): Promise<AgentOutput<SecurityAgentPayload>> {
      const startedAt = new Date().toISOString();
      const warnings: string[] = [];

      try {
        const patchLines = countPatchLines(context);
        const heuristicFindings = collectHeuristicFindings(context);
        const llmFindings =
          includeLlmAnalysis && patchLines <= thresholds.maxPatchLinesForLlm
            ? await collectLlmFindings(context, options, prompts, warnings)
            : [];

        if (includeLlmAnalysis && patchLines > thresholds.maxPatchLinesForLlm) {
          warnings.push(
            `LLM analysis skipped: patch exceeds maxPatchLinesForLlm (${thresholds.maxPatchLinesForLlm}).`
          );
        }

        const findings = finalizeFindings(
          [...heuristicFindings, ...llmFindings],
          thresholds.minRiskScore,
          thresholds.maxFindings
        );

        return {
          stage: 'review',
          agent: 'security-agent',
          status: warnings.length > 0 ? 'partial' : 'success',
          eventId: context.eventId,
          payload: {
            findings,
            thresholds: {
              minRiskScore: thresholds.minRiskScore,
              maxFindings: thresholds.maxFindings
            },
            promptVersion: prompts.promptVersion
          },
          warnings: warnings.length > 0 ? warnings : undefined,
          startedAt,
          completedAt: new Date().toISOString()
        };
      } catch (error) {
        return {
          stage: 'review',
          agent: 'security-agent',
          status: 'failed',
          eventId: context.eventId,
          payload: {
            findings: [],
            thresholds: {
              minRiskScore: thresholds.minRiskScore,
              maxFindings: thresholds.maxFindings
            },
            promptVersion: prompts.promptVersion
          },
          errorMessage: error instanceof Error ? error.message : String(error),
          startedAt,
          completedAt: new Date().toISOString()
        };
      }
    }
  };
};

const collectHeuristicFindings = (context: DiffContext): SecurityFinding[] => {
  const findings: SecurityFinding[] = [];
  for (const file of [...context.files].sort((a, b) => a.path.localeCompare(b.path))) {
    const addedLines = getAddedLines(file.patch);
    if (addedLines.length === 0) {
      continue;
    }

    for (const patchLine of addedLines) {
      for (const rule of SECURITY_RULES) {
        if (!rule.pattern.test(patchLine.content)) {
          continue;
        }
        findings.push(buildHeuristicFinding(file.path, patchLine, rule));
      }

      if (isManifestFile(file.path)) {
        for (const rule of CVE_HINT_RULES) {
          if (!rule.pattern.test(patchLine.content)) {
            continue;
          }
          findings.push(buildHeuristicFinding(file.path, patchLine, rule));
        }
      }
    }
  }
  return findings;
};

const collectLlmFindings = async (
  context: DiffContext,
  options: SecurityAgentOptions,
  prompts: { promptVersion: string; systemPrompt: string; userPromptPreamble: string },
  warnings: string[]
): Promise<SecurityFinding[]> => {
  const llmClient = options.llmClient ?? createLlmClient({ env: options.env });
  try {
    const response = await llmClient.generate({
      temperature: 0,
      maxTokens: 900,
      messages: [
        { role: 'system', content: prompts.systemPrompt },
        {
          role: 'user',
          content: buildLlmPrompt(context, prompts.userPromptPreamble, prompts.promptVersion)
        }
      ]
    });
    return parseLlmFindings(response.text);
  } catch (error) {
    warnings.push(
      `LLM analysis skipped: ${error instanceof Error ? error.message : 'unexpected client error'}.`
    );
    return [];
  }
};

const buildHeuristicFinding = (
  path: string,
  patchLine: PatchLine,
  rule: SecurityRule
): SecurityFinding => ({
  path,
  line: patchLine.line,
  severity: rule.severity,
  title: rule.title,
  message: `${rule.title} detected in diff.`,
  suggestion: rule.remediation,
  category: rule.category,
  owaspCategory: rule.owaspCategory,
  riskScore: rule.riskScore,
  rationale: rule.rationale,
  remediation: rule.remediation,
  evidence: patchLine.content.trim().slice(0, 220),
  source: 'heuristic'
});

const buildLlmPrompt = (
  context: DiffContext,
  preamble: string,
  promptVersion: string
): string => {
  const files = [...context.files]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((file) => ({
      path: file.path,
      patch: file.patch ?? ''
    }));
  return [
    `${preamble}`,
    `PromptVersion: ${promptVersion}`,
    'Return JSON only with this shape:',
    '{"findings":[{"path":"string","line":123,"category":"owasp|secret|injection|cve_hint","severity":"info|warning|error","title":"string","rationale":"string","remediation":"string","riskScore":0.0,"owaspCategory":"string"}]}',
    'Only include findings with riskScore >= 0.65 and line numbers from added lines when possible.',
    `Repository: ${context.repositoryFullName}`,
    `PullRequest: ${context.pullRequestNumber}`,
    `DiffFiles: ${JSON.stringify(files)}`
  ].join('\n');
};

const parseLlmFindings = (text: string): SecurityFinding[] => {
  const jsonText = extractJsonObject(text);
  if (jsonText === undefined) {
    return [];
  }
  const parsed = safeParse<LlmFindingResponse>(jsonText);
  if (!parsed?.findings || !Array.isArray(parsed.findings)) {
    return [];
  }

  const findings: SecurityFinding[] = [];
  for (const candidate of parsed.findings) {
    const normalized = normalizeLlmFinding(candidate);
    if (normalized !== undefined) {
      findings.push(normalized);
    }
  }
  return findings;
};

const normalizeLlmFinding = (
  candidate: NonNullable<LlmFindingResponse['findings']>[number]
): SecurityFinding | undefined => {
  if (
    typeof candidate.path !== 'string' ||
    candidate.path.length === 0 ||
    typeof candidate.title !== 'string' ||
    candidate.title.length === 0 ||
    typeof candidate.rationale !== 'string' ||
    candidate.rationale.length === 0 ||
    typeof candidate.remediation !== 'string' ||
    candidate.remediation.length === 0
  ) {
    return undefined;
  }

  const category = normalizeCategory(candidate.category);
  const severity = normalizeSeverity(candidate.severity);
  if (category === undefined || severity === undefined) {
    return undefined;
  }

  const riskScore = clampRiskScore(candidate.riskScore);
  return {
    path: candidate.path,
    line: normalizeLine(candidate.line),
    severity,
    title: candidate.title.trim().slice(0, 160),
    message: `${candidate.title.trim().slice(0, 160)} detected by LLM analysis.`,
    suggestion: candidate.remediation.trim(),
    category,
    owaspCategory:
      typeof candidate.owaspCategory === 'string' && candidate.owaspCategory.length > 0
        ? candidate.owaspCategory
        : undefined,
    riskScore,
    rationale: candidate.rationale.trim(),
    remediation: candidate.remediation.trim(),
    evidence: 'LLM-derived from patch context',
    source: 'llm'
  };
};

const normalizeCategory = (value: unknown): SecurityFindingCategory | undefined => {
  if (value === 'owasp' || value === 'secret' || value === 'injection' || value === 'cve_hint') {
    return value;
  }
  return undefined;
};

const normalizeSeverity = (value: unknown): ReviewIssueSeverity | undefined => {
  if (value === 'info' || value === 'warning' || value === 'error') {
    return value;
  }
  return undefined;
};

const normalizeLine = (value: unknown): number | undefined => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    return undefined;
  }
  return value;
};

const clampRiskScore = (value: unknown): number => {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return 0.65;
  }
  return Math.min(1, Math.max(0, Number(value.toFixed(2))));
};

const extractJsonObject = (text: string): string | undefined => {
  const trimmed = text.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    return trimmed;
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    return undefined;
  }
  return trimmed.slice(start, end + 1);
};

const finalizeFindings = (
  candidates: readonly SecurityFinding[],
  minRiskScore: number,
  maxFindings: number
): SecurityFinding[] => {
  const deduped = new Map<string, SecurityFinding>();
  for (const candidate of candidates) {
    if (candidate.riskScore < minRiskScore) {
      continue;
    }
    const key = [
      candidate.category,
      candidate.path,
      candidate.line ?? 0,
      candidate.title.trim().toLowerCase()
    ].join('|');
    const existing = deduped.get(key);
    if (existing === undefined || compareFindings(candidate, existing) < 0) {
      deduped.set(key, candidate);
    }
  }

  return [...deduped.values()]
    .sort(compareFindings)
    .slice(0, Math.max(0, maxFindings))
    .map((finding) => ({ ...finding }));
};

const compareFindings = (a: SecurityFinding, b: SecurityFinding): number => {
  if (a.riskScore !== b.riskScore) {
    return b.riskScore - a.riskScore;
  }
  if (a.severity !== b.severity) {
    return SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
  }
  const pathCmp = a.path.localeCompare(b.path);
  if (pathCmp !== 0) {
    return pathCmp;
  }
  const lineCmp = (a.line ?? Number.MAX_SAFE_INTEGER) - (b.line ?? Number.MAX_SAFE_INTEGER);
  if (lineCmp !== 0) {
    return lineCmp;
  }
  const titleCmp = a.title.localeCompare(b.title);
  if (titleCmp !== 0) {
    return titleCmp;
  }
  return a.source.localeCompare(b.source);
};

const countPatchLines = (context: DiffContext): number =>
  context.files.reduce((total, file) => total + getAddedLines(file.patch).length, 0);

const getAddedLines = (patch: string | undefined): PatchLine[] => {
  if (!patch) {
    return [];
  }
  const lines = patch.split(/\r?\n/);
  const added: PatchLine[] = [];
  let nextNewLine = 0;

  for (const line of lines) {
    if (line.startsWith('@@')) {
      const match = /@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      nextNewLine = match ? Number.parseInt(match[1]!, 10) : 0;
      continue;
    }
    if (line.startsWith('+++') || line.startsWith('---')) {
      continue;
    }
    if (line.startsWith('+')) {
      if (nextNewLine > 0) {
        added.push({ line: nextNewLine, content: line.slice(1) });
        nextNewLine += 1;
      }
      continue;
    }
    if (line.startsWith(' ')) {
      if (nextNewLine > 0) {
        nextNewLine += 1;
      }
      continue;
    }
  }
  return added;
};

const isManifestFile = (path: string): boolean =>
  /(^|[\\/])(package-lock\.json|package\.json|yarn\.lock|pnpm-lock\.yaml|requirements\.txt|pom\.xml)$/i.test(
    path
  );

const safeParse = <T>(text: string): T | undefined => {
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
};
