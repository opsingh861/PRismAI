import type { DiffContext, LlmClient, LlmPrompt, LlmResponse, LlmUsageTotals } from '@prismai/shared';
import { describe, expect, it } from 'vitest';

import { buildCodeQualityPrompt, createCodeQualityAgent } from './code-quality-agent.js';

const buildDiff = (): DiffContext => ({
  eventId: 'evt-1',
  repositoryFullName: 'acme/repo',
  pullRequestNumber: 7,
  baseSha: 'abc',
  headSha: 'def',
  generatedAt: '2025-01-01T00:00:00.000Z',
  files: [
    {
      path: 'src/z.ts',
      changeType: 'modified',
      additions: 2,
      deletions: 1,
      patch: '@@ -1,1 +1,2 @@\n-const x=1;\n+const x = 1;\n+const y = 2;'
    },
    {
      path: 'src/a.ts',
      changeType: 'added',
      additions: 3,
      deletions: 0,
      patch: 'line-1\nline-2\nline-3'
    }
  ]
});

class FakeLlmClient implements LlmClient {
  public readonly provider = 'openai' as const;

  public constructor(
    private readonly responseText: string,
    private readonly model = 'test-model',
    private readonly shouldThrow = false
  ) {}

  public async generate(_prompt: LlmPrompt): Promise<LlmResponse> {
    if (this.shouldThrow) {
      throw new Error('network down');
    }

    return {
      provider: this.provider,
      model: this.model,
      text: this.responseText,
      finishReason: 'stop',
      usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30 }
    };
  }

  public getUsage(): LlmUsageTotals {
    return {
      calls: 1,
      promptTokens: 10,
      completionTokens: 20,
      totalTokens: 30
    };
  }
}

describe('buildCodeQualityPrompt', () => {
  it('is deterministic and bounded by configuration', () => {
    const diff = buildDiff();
    const prompt = buildCodeQualityPrompt(diff, { maxFiles: 1, maxPatchCharsPerFile: 9 });

    expect(prompt).toContain('repository: acme/repo');
    expect(prompt).toContain('pullRequestNumber: 7');
    expect(prompt).toContain('- path: src/a.ts');
    expect(prompt).not.toContain('- path: src/z.ts');
    expect(prompt).toContain('    line-1');
    expect(prompt).not.toContain('line-2');
  });
});

describe('createCodeQualityAgent', () => {
  it('returns structured findings with normalization', async () => {
    const llm = new FakeLlmClient(
      JSON.stringify({
        summary: '',
        findings: [
          {
            path: 'src/a.ts',
            line: 12,
            category: 'complexity',
            severity: 'high',
            confidence: '82',
            title: 'Complex conditional',
            message: 'Nested branching is difficult to follow.',
            recommendation: 'Extract helper methods and flatten conditions.'
          },
          {
            path: 'src/unknown.ts',
            category: 'dead-code',
            severity: 'info',
            confidence: 0.2,
            title: 'Unused function',
            message: 'Unused helper remains.',
            actionableMessage: 'Delete unused helper.'
          }
        ]
      })
    );

    const timestamps = ['2025-01-01T00:00:00.000Z', '2025-01-01T00:00:01.000Z'];
    let nowIndex = 0;
    const agent = createCodeQualityAgent({
      llmClient: llm,
      now: () => new Date(timestamps[Math.min(nowIndex++, timestamps.length - 1)] ?? timestamps[0])
    });

    const result = await agent.review(buildDiff());

    expect(result.status).toBe('partial');
    expect(result.stage).toBe('review');
    expect(result.agent).toBe('code-quality-agent');
    expect(result.startedAt).toBe('2025-01-01T00:00:00.000Z');
    expect(result.completedAt).toBe('2025-01-01T00:00:01.000Z');
    expect(result.payload.model).toBe('test-model');
    expect(result.payload.findings).toEqual([
      {
        path: 'src/a.ts',
        line: 12,
        category: 'complexity',
        severity: 'error',
        confidence: 0.82,
        title: 'Complex conditional',
        message: 'Nested branching is difficult to follow.',
        actionableMessage: 'Extract helper methods and flatten conditions.'
      }
    ]);
    expect(result.payload.summary).toBe('Detected 1 code quality issue(s) in changed files.');
    expect(result.warnings).toContain(
      'Some findings were discarded due to invalid schema or unknown file path.'
    );
  });

  it('returns failed status when llm call throws', async () => {
    const agent = createCodeQualityAgent({
      llmClient: new FakeLlmClient('{}', 'test-model', true),
      now: () => new Date('2025-01-01T00:00:00.000Z')
    });

    const result = await agent.review(buildDiff());

    expect(result.status).toBe('failed');
    expect(result.errorMessage).toContain('network down');
    expect(result.payload.findings).toEqual([]);
  });

  it('returns failed status when llm call times out', async () => {
    const timeoutLlmClient: LlmClient = {
      provider: 'openai',
      generate: async () => {
        throw new Error('LLM request timed out after 50ms');
      },
      getUsage: () => ({
        calls: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0
      })
    };
    const agent = createCodeQualityAgent({
      llmClient: timeoutLlmClient,
      now: () => new Date('2025-01-01T00:00:00.000Z')
    });

    const result = await agent.review(buildDiff());

    expect(result.status).toBe('failed');
    expect(result.errorMessage).toContain('timed out');
    expect(result.payload.summary).toBe('Code quality analysis failed.');
    expect(result.payload.findings).toEqual([]);
  });
});

