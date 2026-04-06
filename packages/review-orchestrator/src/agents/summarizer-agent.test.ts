import type { AgentOutput } from '@prismai/shared';
import { describe, expect, it } from 'vitest';

import { createSummarizerAgent } from './summarizer-agent.js';

const baseOutput = (agent: string, payload: unknown): AgentOutput<unknown> => ({
  stage: 'review',
  agent,
  status: 'success',
  eventId: 'evt-1',
  payload,
  startedAt: '2025-01-01T00:00:00.000Z',
  completedAt: '2025-01-01T00:00:01.000Z'
});

describe('createSummarizerAgent', () => {
  it('deduplicates cross-agent findings, ranks them, and emits markdown + ReviewResult', async () => {
    const agent = createSummarizerAgent({
      now: () => new Date('2025-01-01T00:00:02.000Z')
    });

    const result = await agent.run({
      reviewId: 'rev-1',
      eventId: 'evt-1',
      repositoryFullName: 'acme/repo',
      pullRequestNumber: 9,
      agentOutputs: [
        baseOutput('security-agent', {
          model: 'sec-model',
          findings: [
            {
              path: 'src/db.ts',
              line: 18,
              severity: 'error',
              title: 'Potential SQL injection via string concatenation',
              message: 'Query string interpolation can allow attacker-controlled SQL.',
              remediation: 'Use parameterized queries.',
              riskScore: 0.96
            }
          ]
        }),
        baseOutput('code-quality-agent', {
          model: 'quality-model',
          findings: [
            {
              path: 'src/db.ts',
              line: 18,
              severity: 'warning',
              title: 'Potential SQL injection via string concatenation',
              message: 'Query string interpolation can allow attacker-controlled SQL.',
              actionableMessage: 'Refactor to prepared statements.',
              confidence: 0.8
            }
          ]
        }),
        baseOutput('performance-agent', {
          model: 'perf-model',
          findings: [
            {
              path: 'src/users.ts',
              line: 5,
              severity: 'warning',
              title: 'N+1 query in loop',
              message: 'Each user iteration triggers a query.',
              suggestion: 'Batch IDs and fetch once.',
              performanceImpact: 'high'
            }
          ]
        })
      ]
    });

    expect(result.status).toBe('success');
    expect(result.payload.inputFindingCount).toBe(3);
    expect(result.payload.dedupedFindingCount).toBe(2);
    expect(result.payload.findings[0]?.severity).toBe('error');
    expect(result.payload.reviewResult.decision).toBe('request_changes');
    expect(result.payload.reviewResult.issues).toHaveLength(2);
    expect(result.payload.reviewResult.model).toBe('perf-model, quality-model, sec-model');
    expect(result.payload.markdownSummary).toContain('Findings: **2 unique** from 3 reported');
    expect(result.payload.markdownSummary).toContain('Potential SQL injection via string concatenation');
  });

  it('uses deterministic tie-breaking order for equal-ranked findings', async () => {
    const agent = createSummarizerAgent({
      now: () => new Date('2025-01-01T00:00:00.000Z')
    });

    const result = await agent.run({
      reviewId: 'rev-2',
      eventId: 'evt-2',
      repositoryFullName: 'acme/repo',
      pullRequestNumber: 10,
      agentOutputs: [
        baseOutput('code-quality-agent', {
          findings: [
            {
              path: 'src/z.ts',
              line: 20,
              severity: 'warning',
              title: 'Complex branching',
              message: 'Nested conditionals reduce readability.',
              confidence: 0.75,
              actionableMessage: 'Extract helper methods.'
            },
            {
              path: 'src/a.ts',
              line: 2,
              severity: 'warning',
              title: 'Complex branching',
              message: 'Nested conditionals reduce readability.',
              confidence: 0.75,
              actionableMessage: 'Extract helper methods.'
            }
          ]
        })
      ]
    });

    expect(result.payload.findings.map((finding) => finding.path)).toEqual(['src/a.ts', 'src/z.ts']);
  });

  it('approves when there are no findings', async () => {
    const agent = createSummarizerAgent({
      now: () => new Date('2025-01-01T00:00:00.000Z')
    });

    const result = await agent.run({
      reviewId: 'rev-3',
      eventId: 'evt-3',
      repositoryFullName: 'acme/repo',
      pullRequestNumber: 11,
      agentOutputs: [baseOutput('security-agent', { findings: [] })]
    });

    expect(result.payload.reviewResult.decision).toBe('approve');
    expect(result.payload.reviewResult.issues).toEqual([]);
    expect(result.payload.markdownSummary).toContain('No actionable findings detected.');
  });
});
