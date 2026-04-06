import type { DiffContext, LlmClient, LlmPrompt, LlmResponse, LlmUsageTotals } from '@prismai/shared';
import { createSecurityAgent } from './security-agent.js';

const buildContext = (patch: string, path = 'src/service.ts'): DiffContext => ({
  eventId: 'evt-123',
  repositoryFullName: 'org/repo',
  pullRequestNumber: 42,
  baseSha: 'base',
  headSha: 'head',
  files: [
    {
      path,
      changeType: 'modified',
      additions: 1,
      deletions: 0,
      patch
    }
  ],
  generatedAt: new Date('2025-01-01T00:00:00.000Z').toISOString()
});

const mockLlmClient = (text: string): LlmClient => ({
  provider: 'openai',
  generate: async (_prompt: LlmPrompt): Promise<LlmResponse> => ({
    provider: 'openai',
    model: 'test-model',
    text,
    finishReason: 'stop',
    usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }
  }),
  getUsage: (): LlmUsageTotals => ({
    calls: 1,
    promptTokens: 1,
    completionTokens: 1,
    totalTokens: 2
  })
});

describe('createSecurityAgent', () => {
  it('detects deterministic heuristic findings for secrets and injections', async () => {
    const agent = createSecurityAgent({ includeLlmAnalysis: false });
    const context = buildContext(
      ['@@ -1,1 +1,4 @@', '+const password = "S3cr3tP@ssw0rd";', '+query("SELECT * FROM users WHERE id=" + userId);'].join(
        '\n'
      )
    );

    const output = await agent.run(context);

    expect(output.status).toBe('success');
    expect(output.payload.findings).toHaveLength(2);
    expect(output.payload.findings[0]?.category).toBe('secret');
    expect(output.payload.findings[1]?.category).toBe('injection');
    expect(output.payload.findings.every((finding) => finding.remediation.length > 0)).toBe(true);
  });

  it('keeps only high-risk findings and maxFindings limit', async () => {
    const agent = createSecurityAgent({
      llmClient: mockLlmClient(
        JSON.stringify({
          findings: [
            {
              path: 'src/a.ts',
              line: 10,
              category: 'owasp',
              severity: 'warning',
              title: 'Potential XSS',
              rationale: 'Unsafe HTML rendering',
              remediation: 'Escape output',
              riskScore: 0.72
            },
            {
              path: 'src/b.ts',
              line: 2,
              category: 'owasp',
              severity: 'info',
              title: 'Low-confidence issue',
              rationale: 'Likely benign',
              remediation: 'Review manually',
              riskScore: 0.21
            }
          ]
        })
      ),
      thresholds: {
        minRiskScore: 0.7,
        maxFindings: 1
      }
    });

    const context = buildContext('@@ -1,1 +1,1 @@\n+const ok = true;');
    const output = await agent.run(context);

    expect(output.status).toBe('success');
    expect(output.payload.findings).toHaveLength(1);
    expect(output.payload.findings[0]?.title).toBe('Potential XSS');
  });

  it('returns partial status when LLM analysis errors', async () => {
    const failingLlmClient: LlmClient = {
      provider: 'openai',
      generate: async () => {
        throw new Error('llm unavailable');
      },
      getUsage: () => ({
        calls: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0
      })
    };
    const agent = createSecurityAgent({ llmClient: failingLlmClient });
    const output = await agent.run(buildContext('@@ -1,1 +1,1 @@\n+const ok = true;'));

    expect(output.status).toBe('partial');
    expect(output.warnings?.[0]).toContain('LLM analysis skipped');
  });

  it('keeps heuristic findings when LLM analysis times out', async () => {
    const timeoutLlmClient: LlmClient = {
      provider: 'openai',
      generate: async () => {
        throw new Error('LLM request timed out after 100ms');
      },
      getUsage: () => ({
        calls: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0
      })
    };
    const agent = createSecurityAgent({ llmClient: timeoutLlmClient });
    const output = await agent.run(
      buildContext('@@ -1,1 +1,1 @@\n+const password = "hardcoded_secret_123";')
    );

    expect(output.status).toBe('partial');
    expect(output.payload.findings).toHaveLength(1);
    expect(output.payload.findings[0]?.category).toBe('secret');
    expect(output.warnings?.[0]).toContain('timed out');
  });

  it('adds CVE hints from package manifests', async () => {
    const agent = createSecurityAgent({ includeLlmAnalysis: false });
    const output = await agent.run(
      buildContext('@@ -1,1 +1,1 @@\n+"lodash": "4.17.20"', 'package.json')
    );

    expect(output.payload.findings).toHaveLength(1);
    expect(output.payload.findings[0]?.category).toBe('cve_hint');
  });
});
