import type { DiffContext, LlmClient, LlmPrompt, LlmResponse, LlmUsageTotals } from '@prismai/shared';
import { describe, expect, it } from 'vitest';

import { createPerformanceAgent } from './performance-agent.js';

const buildDiff = (): DiffContext => ({
  eventId: 'evt-performance-1',
  repositoryFullName: 'acme/service',
  pullRequestNumber: 42,
  baseSha: 'aaa',
  headSha: 'bbb',
  generatedAt: '2025-01-01T00:00:00.000Z',
  files: [
    {
      path: 'src/users.ts',
      changeType: 'modified',
      additions: 4,
      deletions: 1,
      patch: '@@ -1,2 +1,4 @@\n-const a = 1;\n+const a = 1;\n+for (const u of users) { await db.findPosts(u.id); }'
    },
    {
      path: 'src/api/list.ts',
      changeType: 'added',
      additions: 3,
      deletions: 0,
      patch: '@@ -0,0 +1,3 @@\n+export const list = async () => db.findMany();'
    }
  ]
});

class FakeLlmClient implements LlmClient {
  public readonly provider = 'openai' as const;
  public prompts: LlmPrompt[] = [];

  public constructor(
    private readonly responseText: string,
    private readonly shouldThrow = false,
    private readonly model = 'test-performance-model'
  ) {}

  public async generate(prompt: LlmPrompt): Promise<LlmResponse> {
    this.prompts.push(prompt);
    if (this.shouldThrow) {
      throw new Error('upstream error');
    }
    return {
      provider: this.provider,
      model: this.model,
      text: this.responseText,
      finishReason: 'stop',
      usage: { promptTokens: 9, completionTokens: 13, totalTokens: 22 }
    };
  }

  public getUsage(): LlmUsageTotals {
    return {
      calls: this.prompts.length,
      promptTokens: 9 * this.prompts.length,
      completionTokens: 13 * this.prompts.length,
      totalTokens: 22 * this.prompts.length
    };
  }
}

describe('createPerformanceAgent', () => {
  it('emits normalized structured findings with deterministic ordering', async () => {
    const llm = new FakeLlmClient(
      JSON.stringify({
        summary: '',
        findings: [
          {
            path: 'src/users.ts',
            line: 8,
            severity: 'warning',
            title: 'N+1 query in loop',
            message: 'User loop triggers one query per row.',
            category: 'n_plus_one_query',
            performanceImpact: 'high',
            suggestedFix: 'Batch by user ids and fetch posts in one query.'
          },
          {
            path: 'src/api/list.ts',
            line: 2,
            severity: 'warning',
            title: 'Unbounded list endpoint',
            message: 'Endpoint reads all rows without pagination.',
            category: 'missing_pagination',
            performanceImpact: 'medium',
            suggestedFix: 'Require page/limit and enforce max page size.'
          },
          { path: 'src/api/list.ts', title: 'bad row' }
        ]
      })
    );
    const times = ['2025-01-01T00:00:00.000Z', '2025-01-01T00:00:01.000Z'];
    let index = 0;
    const agent = createPerformanceAgent({
      llmClient: llm,
      now: () => new Date(times[Math.min(index++, times.length - 1)] ?? times[0])
    });

    const result = await agent.run(buildDiff());

    expect(result.status).toBe('partial');
    expect(result.agent).toBe('performance-agent');
    expect(result.stage).toBe('review');
    expect(result.startedAt).toBe('2025-01-01T00:00:00.000Z');
    expect(result.completedAt).toBe('2025-01-01T00:00:01.000Z');
    expect(result.payload.model).toBe('test-performance-model');
    expect(result.payload.tokenUsage.totalTokens).toBe(22);
    expect(result.payload.summary).toBe('Detected 2 performance issue(s).');
    expect(result.payload.findings.map((finding) => finding.path)).toEqual([
      'src/api/list.ts',
      'src/users.ts'
    ]);
    expect(result.warnings).toContain('Skipped finding at index 2: missing required fields.');
  });

  it('applies deterministic prompt defaults and prompt context limits', async () => {
    const llm = new FakeLlmClient('{"summary":"ok","findings":[]}');
    let capturedFiles = 0;
    let capturedPatch = '';
    const agent = createPerformanceAgent({
      llmClient: llm,
      promptOptions: { maxFiles: 1, maxPatchCharacters: 12, maxTokens: 400 },
      userPromptTemplate: (context) => {
        capturedFiles = context.files.length;
        capturedPatch = context.files[0]?.patch ?? '';
        return 'custom prompt';
      }
    });

    await agent.run(buildDiff());

    expect(capturedFiles).toBe(1);
    expect(capturedPatch).toContain('...[truncated]');
    expect(llm.prompts).toHaveLength(1);
    expect(llm.prompts[0]?.temperature).toBe(0);
    expect(llm.prompts[0]?.topP).toBe(1);
    expect(llm.prompts[0]?.maxTokens).toBe(400);
  });

  it('returns failed output when llm request throws', async () => {
    const agent = createPerformanceAgent({
      llmClient: new FakeLlmClient('{}', true),
      now: () => new Date('2025-01-01T00:00:00.000Z')
    });

    const result = await agent.run(buildDiff());

    expect(result.status).toBe('failed');
    expect(result.errorMessage).toContain('upstream error');
    expect(result.payload.findings).toEqual([]);
  });

  it('returns failed output when llm request times out', async () => {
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
    const agent = createPerformanceAgent({
      llmClient: timeoutLlmClient,
      now: () => new Date('2025-01-01T00:00:00.000Z')
    });

    const result = await agent.run(buildDiff());

    expect(result.status).toBe('failed');
    expect(result.errorMessage).toContain('timed out');
    expect(result.payload.summary).toBe('Performance analysis failed.');
    expect(result.payload.findings).toEqual([]);
  });
});
