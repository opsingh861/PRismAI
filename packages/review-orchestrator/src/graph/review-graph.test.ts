import type { TypedProducer } from '@prismai/event-bus';
import type { AgentOutput, DiffContext, ReviewCache } from '@prismai/shared';
import { describe, expect, it, vi } from 'vitest';

import type {
  CodeQualityPayload,
  PerformanceAgentPayload,
  SecurityAgentPayload,
  SummarizerAgentPayload
} from '../agents/index.js';
import { createReviewEmitNode, runReviewOrchestrator } from './review-graph.js';

const createChunk = (eventId: string, index: number): DiffContext => ({
  eventId,
  repositoryFullName: 'octo/repo',
  pullRequestNumber: 42,
  baseSha: 'base-sha',
  headSha: 'head-sha',
  generatedAt: '2025-01-01T00:00:00.000Z',
  files: [
    {
      path: `src/file-${String(index)}.ts`,
      changeType: 'modified',
      additions: 1,
      deletions: 0,
      patch: '@@ -1,0 +1,1 @@\n+const value = 1;'
    }
  ]
});

const makeOutput = <TPayload>(agent: string, eventId: string, payload: TPayload): AgentOutput<TPayload> => ({
  stage: 'review',
  agent,
  status: 'success',
  eventId,
  payload,
  startedAt: '2025-01-01T00:00:00.000Z',
  completedAt: '2025-01-01T00:00:00.010Z'
});

const createStableAgents = () => {
  const security = {
    run: async (context: DiffContext): Promise<AgentOutput<SecurityAgentPayload>> =>
      makeOutput('security-agent', context.eventId, {
        findings: [],
        thresholds: {
          minRiskScore: 0.65,
          maxFindings: 25
        },
        promptVersion: 'test'
      })
  };

  const performance = {
    run: async (context: DiffContext): Promise<AgentOutput<PerformanceAgentPayload>> =>
      makeOutput('performance-agent', context.eventId, {
        repositoryFullName: context.repositoryFullName,
        pullRequestNumber: context.pullRequestNumber,
        summary: 'No performance regressions.',
        findings: [],
        model: 'test-model',
        tokenUsage: {
          promptTokens: 10,
          completionTokens: 20,
          totalTokens: 30
        }
      })
  };

  const codeQuality = {
    run: async (context: DiffContext): Promise<AgentOutput<CodeQualityPayload>> =>
      makeOutput('code-quality-agent', context.eventId, {
        summary: 'No code quality concerns.',
        findings: [],
        model: 'test-model'
      })
  };

  const summarizer = {
    run: async ({
      reviewId,
      eventId,
      repositoryFullName,
      pullRequestNumber,
      agentOutputs
    }: {
      reviewId: string;
      eventId: string;
      repositoryFullName: string;
      pullRequestNumber: number;
      agentOutputs: readonly AgentOutput<unknown>[];
    }): Promise<AgentOutput<SummarizerAgentPayload>> =>
      makeOutput('summarizer-agent', eventId, {
        reviewResult: {
          reviewId,
          eventId,
          repositoryFullName,
          pullRequestNumber,
          decision: 'comment',
          summary: `Aggregated ${String(agentOutputs.length)} outputs.`,
          issues: [],
          model: 'summarizer-test',
          latencyMs: 100,
          createdAt: '2025-01-01T00:00:01.000Z'
        },
        markdownSummary: '## Summary',
        findings: [],
        inputFindingCount: 0,
        dedupedFindingCount: 0
      })
  };

  return { security, performance, codeQuality, summarizer };
};

describe('review orchestrator graph', () => {
  it('routes chunks, fans out to three agents, summarizes, and emits payload', async () => {
    const agentStartTimestamps = new Map<string, number>();

    const security = {
      run: async (context: DiffContext): Promise<AgentOutput<SecurityAgentPayload>> => {
        if (!agentStartTimestamps.has('security')) {
          agentStartTimestamps.set('security', Date.now());
        }
        await new Promise((resolve) => setTimeout(resolve, 40));
        return makeOutput('security-agent', context.eventId, {
          findings: [
            {
              path: context.files[0]?.path ?? 'unknown',
              severity: 'error',
              title: 'Hardcoded secret',
              message: 'Secret was committed in plain text.',
              category: 'secret',
              riskScore: 0.95,
              rationale: 'Credential leakage risk.',
              remediation: 'Move secret to vault.',
              evidence: 'const password = "secret"',
              source: 'heuristic'
            }
          ],
          thresholds: {
            minRiskScore: 0.65,
            maxFindings: 25
          },
          promptVersion: 'test'
        });
      }
    };

    const performance = {
      run: async (context: DiffContext): Promise<AgentOutput<PerformanceAgentPayload>> => {
        if (!agentStartTimestamps.has('performance')) {
          agentStartTimestamps.set('performance', Date.now());
        }
        await new Promise((resolve) => setTimeout(resolve, 40));
        return makeOutput('performance-agent', context.eventId, {
          repositoryFullName: context.repositoryFullName,
          pullRequestNumber: context.pullRequestNumber,
          summary: 'Potential quadratic loop detected.',
          findings: [
            {
              path: context.files[0]?.path ?? 'unknown',
              severity: 'warning',
              title: 'Nested loop in request path',
              message: 'Can regress under high cardinality.',
              suggestion: 'Use indexed lookup to reduce complexity.',
              category: 'quadratic_hotspot',
              performanceImpact: 'high'
            }
          ],
          model: 'test-model',
          tokenUsage: {
            promptTokens: 10,
            completionTokens: 20,
            totalTokens: 30
          }
        });
      }
    };

    const codeQuality = {
      run: async (context: DiffContext): Promise<AgentOutput<CodeQualityPayload>> => {
        if (!agentStartTimestamps.has('code_quality')) {
          agentStartTimestamps.set('code_quality', Date.now());
        }
        await new Promise((resolve) => setTimeout(resolve, 40));
        return makeOutput('code-quality-agent', context.eventId, {
          summary: 'Naming can be improved.',
          findings: [
            {
              path: context.files[0]?.path ?? 'unknown',
              category: 'naming',
              severity: 'info',
              confidence: 0.81,
              title: 'Ambiguous variable name',
              message: 'Variable does not explain intent.',
              actionableMessage: 'Rename for stronger intent.'
            }
          ],
          model: 'test-model'
        });
      }
    };

    const summarizer = {
      run: async ({
        reviewId,
        eventId,
        repositoryFullName,
        pullRequestNumber,
        agentOutputs
      }: {
        reviewId: string;
        eventId: string;
        repositoryFullName: string;
        pullRequestNumber: number;
        agentOutputs: readonly AgentOutput<unknown>[];
      }): Promise<AgentOutput<SummarizerAgentPayload>> =>
        makeOutput('summarizer-agent', eventId, {
          reviewResult: {
            reviewId,
            eventId,
            repositoryFullName,
            pullRequestNumber,
            decision: 'request_changes',
            summary: `Aggregated ${String(agentOutputs.length)} outputs.`,
            issues: [],
            model: 'summarizer-test',
            latencyMs: 100,
            createdAt: '2025-01-01T00:00:01.000Z'
          },
          markdownSummary: '## Summary',
          findings: [],
          inputFindingCount: 3,
          dedupedFindingCount: 2
        })
    };

    const state = await runReviewOrchestrator(
      {
        reviewId: 'review-1',
        eventId: 'evt-1',
        repositoryFullName: 'octo/repo',
        pullRequestNumber: 42,
        baseSha: 'base-sha',
        headSha: 'head-sha',
        diffHash: 'diff-hash',
        diffContexts: [createChunk('evt-1', 0), createChunk('evt-1', 1)],
        requestedAt: '2025-01-01T00:00:00.000Z'
      },
      {
        agents: { security, performance, codeQuality, summarizer },
        now: () => new Date('2025-01-01T00:00:02.000Z')
      }
    );

    expect(state.chunkRouting.security).toHaveLength(2);
    expect(state.chunkRouting.performance).toHaveLength(2);
    expect(state.chunkRouting.codeQuality).toHaveLength(2);
    expect(state.securityOutputs).toHaveLength(2);
    expect(state.performanceOutputs).toHaveLength(2);
    expect(state.codeQualityOutputs).toHaveLength(2);
    expect(state.summaryOutput?.payload.reviewResult.summary).toContain('6 outputs');
    expect(state.emitPayload?.reviewResult.decision).toBe('request_changes');
    expect(state.emitPayload?.agentOutputs.security).toHaveLength(2);

    const starts = [...agentStartTimestamps.values()].sort((left, right) => left - right);
    expect(starts).toHaveLength(3);
    expect((starts[2] ?? 0) - (starts[0] ?? 0)).toBeLessThan(35);
    expect(state.warnings).toContain('emit: no publisher configured.');
  });

  it('publishes review.completed, populates cache, and emits analytics through emit dependencies', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const producerSend = vi.fn(async (_input?: any) => undefined);
    const producer = {
      send: producerSend
    } as unknown as Pick<TypedProducer<Record<string, unknown>>, 'send'>;
    const reviewCache = {
      set: vi.fn(async () => undefined)
    } as unknown as Pick<ReviewCache, 'set'>;
    const agents = createStableAgents();

    const state = await runReviewOrchestrator(
      {
        reviewId: 'review-emit-1',
        eventId: 'evt-emit-1',
        repositoryFullName: 'octo/repo',
        pullRequestNumber: 42,
        baseSha: 'base-sha',
        headSha: 'head-sha',
        diffHash: 'diff-hash',
        diffContexts: [createChunk('evt-emit-1', 0)],
        requestedAt: '2025-01-01T00:00:00.000Z'
      },
      {
        agents,
        emitDependencies: {
          producer,
          reviewCache,
          reviewCompletedTopic: 'review.completed',
          analyticsTopic: 'analytics.events',
          messageKey: ({ repositoryFullName, pullRequestNumber }) =>
            `${repositoryFullName}#${String(pullRequestNumber)}`
        },
        now: () => new Date('2025-01-01T00:00:02.000Z')
      }
    );

    expect(reviewCache.set).toHaveBeenCalledWith('diff-hash', {
      reviewResult: state.emitPayload?.reviewResult,
      markdownSummary: '## Summary'
    });
    expect(producerSend).toHaveBeenCalledTimes(2);
    expect(producerSend.mock.calls[0]?.[0]).toMatchObject({
      topic: 'review.completed',
      key: 'octo/repo#42',
      message: {
        eventId: 'evt-emit-1',
        cacheHit: false,
        diffHash: 'diff-hash'
      }
    });
    expect(producerSend.mock.calls[1]?.[0]).toMatchObject({
      topic: 'analytics.events',
      key: 'octo/repo#42',
      message: {
        name: 'review.completed',
        outcome: 'success',
        repositoryFullName: 'octo/repo',
        pullRequestNumber: 42
      }
    });
    expect(state.warnings).toHaveLength(0);
  });

  it('emits failure analytics when publish/cache step fails', async () => {
    const producerSend = vi.fn(async ({ topic }: { topic: string }) => {
      if (topic === 'review.completed') {
        throw new Error('broker unavailable');
      }
    });
    const producer = {
      send: producerSend
    } as unknown as Pick<TypedProducer<Record<string, unknown>>, 'send'>;
    const reviewCache = {
      set: vi.fn(async () => undefined)
    } as unknown as Pick<ReviewCache, 'set'>;
    const emitNode = createReviewEmitNode({
      producer,
      reviewCache,
      reviewCompletedTopic: 'review.completed',
      analyticsTopic: 'analytics.events'
    });
    const agents = createStableAgents();

    await expect(
      runReviewOrchestrator(
        {
          reviewId: 'review-emit-2',
          eventId: 'evt-emit-2',
          repositoryFullName: 'octo/repo',
          pullRequestNumber: 42,
          baseSha: 'base-sha',
          headSha: 'head-sha',
          diffHash: 'diff-hash',
          diffContexts: [createChunk('evt-emit-2', 0)],
          requestedAt: '2025-01-01T00:00:00.000Z'
        },
        {
          agents,
          emitNode,
          now: () => new Date('2025-01-01T00:00:02.000Z')
        }
      )
    ).rejects.toThrow('Failed to emit review completion side effects.');

    expect(producerSend).toHaveBeenCalledTimes(2);
    expect(producerSend.mock.calls[1]?.[0]).toMatchObject({
      topic: 'analytics.events',
      message: {
        name: 'review.completed',
        outcome: 'failure'
      }
    });
  });

  it('propagates chunk warnings and summarizer partial status in graph state', async () => {
    const agents = createStableAgents();
    const state = await runReviewOrchestrator(
      {
        reviewId: 'review-warning-1',
        eventId: 'evt-warning-1',
        repositoryFullName: 'octo/repo',
        pullRequestNumber: 42,
        baseSha: 'base-sha',
        headSha: 'head-sha',
        diffHash: 'diff-hash',
        diffContexts: [createChunk('evt-warning-1', 0)],
        requestedAt: '2025-01-01T00:00:00.000Z'
      },
      {
        agents: {
          ...agents,
          security: {
            run: async (context: DiffContext): Promise<AgentOutput<SecurityAgentPayload>> => ({
              ...makeOutput('security-agent', context.eventId, {
                findings: [],
                thresholds: {
                  minRiskScore: 0.65,
                  maxFindings: 25
                },
                promptVersion: 'test'
              }),
              status: 'partial',
              warnings: ['chunk timeout fallback used']
            })
          }
        },
        now: () => new Date('2025-01-01T00:00:02.000Z')
      }
    );

    expect(state.summaryOutput?.status).toBe('partial');
    expect(state.warnings).toContain('security-agent[chunk]: chunk timeout fallback used');
    expect(state.warnings).toContain('summarizer: Input agent "security-agent" status was "partial".');
  });

  it('fails orchestration when an agent throws a timeout error', async () => {
    const agents = createStableAgents();
    await expect(
      runReviewOrchestrator(
        {
          reviewId: 'review-timeout-1',
          eventId: 'evt-timeout-1',
          repositoryFullName: 'octo/repo',
          pullRequestNumber: 42,
          baseSha: 'base-sha',
          headSha: 'head-sha',
          diffHash: 'diff-hash',
          diffContexts: [createChunk('evt-timeout-1', 0)],
          requestedAt: '2025-01-01T00:00:00.000Z'
        },
        {
          agents: {
            ...agents,
            performance: {
              run: async () => {
                throw new Error('LLM request timed out after 100ms');
              }
            }
          },
          now: () => new Date('2025-01-01T00:00:02.000Z')
        }
      )
    ).rejects.toThrow('timed out');
  });
});
