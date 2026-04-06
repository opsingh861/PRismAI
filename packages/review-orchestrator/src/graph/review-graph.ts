import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import type { TypedProducer } from '@prismai/event-bus';
import type {
  AgentOutput,
  AnalyticsEvent,
  DiffContext,
  ReviewCache,
  ReviewCompletedCacheEnvelope,
  ReviewResult
} from '@prismai/shared';

import {
  createCodeQualityAgent,
  createPerformanceAgent,
  createSecurityAgent,
  createSummarizerAgent,
  type CodeQualityAgent,
  type CodeQualityPayload,
  type PerformanceAgent,
  type PerformanceAgentPayload,
  type SecurityAgent,
  type SecurityAgentPayload,
  type SummarizerAgent,
  type SummarizerAgentPayload
} from '../agents/index.js';

export interface ReviewGraphInput {
  reviewId: string;
  eventId: string;
  repositoryFullName: string;
  pullRequestNumber: number;
  baseSha: string;
  headSha: string;
  diffHash: string;
  diffContexts: DiffContext[];
  requestedAt: string;
}

export interface RoutedChunk {
  chunkIndex: number;
  context: DiffContext;
}

export interface ChunkRouting {
  security: RoutedChunk[];
  performance: RoutedChunk[];
  codeQuality: RoutedChunk[];
}

export interface AgentChunkOutput<TPayload> {
  chunkIndex: number;
  output: AgentOutput<TPayload>;
}

export interface ReviewEmitPayload {
  reviewId: string;
  eventId: string;
  repositoryFullName: string;
  pullRequestNumber: number;
  baseSha: string;
  headSha: string;
  diffHash: string;
  requestedAt: string;
  completedAt: string;
  reviewResult: ReviewResult;
  markdownSummary: string;
  findings: SummarizerAgentPayload['findings'];
  agentOutputs: {
    security: AgentChunkOutput<SecurityAgentPayload>[];
    performance: AgentChunkOutput<PerformanceAgentPayload>[];
    codeQuality: AgentChunkOutput<CodeQualityPayload>[];
  };
}

export interface ReviewCompletedEvent extends ReviewCompletedCacheEnvelope {
  eventId: string;
  repositoryFullName: string;
  pullRequestNumber: number;
  baseSha: string;
  headSha: string;
  diffHash: string;
  completedAt: string;
  cacheHit: false;
}

export type ReviewEmitProducerTopics = Record<string, ReviewCompletedEvent | AnalyticsEvent>;

export interface ReviewEmitNodeDependencies {
  producer: Pick<TypedProducer<ReviewEmitProducerTopics>, 'send'>;
  reviewCache: Pick<ReviewCache, 'set'>;
  reviewCompletedTopic: string;
  analyticsTopic: string;
  messageKey?: (payload: ReviewEmitPayload) => string;
}

export interface ReviewState {
  input: ReviewGraphInput;
  chunkRouting: ChunkRouting;
  securityOutputs: AgentChunkOutput<SecurityAgentPayload>[];
  performanceOutputs: AgentChunkOutput<PerformanceAgentPayload>[];
  codeQualityOutputs: AgentChunkOutput<CodeQualityPayload>[];
  summaryOutput: AgentOutput<SummarizerAgentPayload> | undefined;
  emitPayload: ReviewEmitPayload | undefined;
  warnings: string[];
}

export interface ReviewGraphAgents {
  security: Pick<SecurityAgent, 'run'>;
  performance: Pick<PerformanceAgent, 'run'>;
  codeQuality: Pick<CodeQualityAgent, 'run'>;
  summarizer: Pick<SummarizerAgent, 'run'>;
}

export interface ReviewGraphOptions {
  agents?: Partial<ReviewGraphAgents>;
  emitNode?: (payload: ReviewEmitPayload, state: ReviewState) => Promise<void> | void;
  emitDependencies?: ReviewEmitNodeDependencies;
  now?: () => Date;
}

const parseRepositoryFullName = (repositoryFullName: string): { owner: string; name: string } => {
  const [owner = '', ...nameParts] = repositoryFullName.split('/');
  const name = nameParts.join('/');

  return { owner, name };
};

const toDurationMs = (requestedAtIso: string, completedAtIso: string): number | undefined => {
  const requestedAt = Date.parse(requestedAtIso);
  const completedAt = Date.parse(completedAtIso);

  if (Number.isNaN(requestedAt) || Number.isNaN(completedAt)) {
    return undefined;
  }

  return Math.max(0, completedAt - requestedAt);
};

export const createReviewEmitNode =
  (dependencies: ReviewEmitNodeDependencies) =>
  async (payload: ReviewEmitPayload, _state: ReviewState): Promise<void> => {
    const messageKey = dependencies.messageKey?.(payload) ?? payload.repositoryFullName;
    const reviewCompletedEvent: ReviewCompletedEvent = {
      eventId: payload.eventId,
      repositoryFullName: payload.repositoryFullName,
      pullRequestNumber: payload.pullRequestNumber,
      baseSha: payload.baseSha,
      headSha: payload.headSha,
      diffHash: payload.diffHash,
      completedAt: payload.completedAt,
      cacheHit: false,
      reviewResult: payload.reviewResult,
      markdownSummary: payload.markdownSummary
    };

    const completionResult = await Promise.allSettled([
      dependencies.producer.send({
        topic: dependencies.reviewCompletedTopic,
        key: messageKey,
        message: reviewCompletedEvent
      }),
      dependencies.reviewCache.set(payload.diffHash, {
        reviewResult: payload.reviewResult,
        markdownSummary: payload.markdownSummary
      })
    ]);

    const reviewPublishError = completionResult[0].status === 'rejected' ? completionResult[0].reason : null;
    const cachePopulateError = completionResult[1].status === 'rejected' ? completionResult[1].reason : null;
    const { owner, name } = parseRepositoryFullName(payload.repositoryFullName);
    const durationMs = toDurationMs(payload.requestedAt, payload.completedAt);

    const analyticsEvent: AnalyticsEvent = {
      eventId: `${payload.eventId}:review_completed`,
      name: 'review.completed',
      stage: 'review',
      occurredAt: payload.completedAt,
      repositoryFullName: payload.repositoryFullName,
      pullRequestNumber: payload.pullRequestNumber,
      outcome: reviewPublishError || cachePopulateError ? 'failure' : 'success',
      ...(durationMs !== undefined ? { durationMs } : {}),
      metadata: {
        repositoryOwner: owner,
        repositoryName: name,
        decision: payload.reviewResult.decision,
        issueCount: payload.reviewResult.issues.length,
        reviewPublished: !reviewPublishError,
        cachePopulated: !cachePopulateError,
        diffHash: payload.diffHash,
        ...(reviewPublishError
          ? {
              publishError:
                reviewPublishError instanceof Error
                  ? reviewPublishError.message
                  : String(reviewPublishError)
            }
          : {}),
        ...(cachePopulateError
          ? {
              cacheError:
                cachePopulateError instanceof Error ? cachePopulateError.message : String(cachePopulateError)
            }
          : {})
      }
    };

    const analyticsResult = await Promise.allSettled([
      dependencies.producer.send({
        topic: dependencies.analyticsTopic,
        key: messageKey,
        message: analyticsEvent
      })
    ]);

    const analyticsPublishError = analyticsResult[0].status === 'rejected' ? analyticsResult[0].reason : null;
    const failures = [reviewPublishError, cachePopulateError, analyticsPublishError].filter(
      (failure): failure is unknown => failure !== null
    );

    if (failures.length > 0) {
      throw new AggregateError(failures, 'Failed to emit review completion side effects.');
    }
  };

const defaultChunkRouting = (): ChunkRouting => ({
  security: [],
  performance: [],
  codeQuality: []
});

const lastValue = <T>() => ({ value: (_prev: T, next: T) => next });

const ReviewStateAnnotation = Annotation.Root({
  input: Annotation<ReviewGraphInput>(),
  chunkRouting: Annotation<ChunkRouting>({
    value: (_prev, next) => next,
    default: defaultChunkRouting
  }),
  securityOutputs: Annotation<AgentChunkOutput<SecurityAgentPayload>[]>({
    value: (_prev, next) => next,
    default: () => []
  }),
  performanceOutputs: Annotation<AgentChunkOutput<PerformanceAgentPayload>[]>({
    value: (_prev, next) => next,
    default: () => []
  }),
  codeQualityOutputs: Annotation<AgentChunkOutput<CodeQualityPayload>[]>({
    value: (_prev, next) => next,
    default: () => []
  }),
  summaryOutput: Annotation<AgentOutput<SummarizerAgentPayload> | undefined>({
    value: (_prev, next) => next,
    default: () => undefined
  }),
  emitPayload: Annotation<ReviewEmitPayload | undefined>({
    value: (_prev, next) => next,
    default: () => undefined
  }),
  warnings: Annotation<string[]>({
    reducer: (left, right) => [...left, ...right],
    default: () => []
  })
});

const toChunkList = (contexts: readonly DiffContext[]): RoutedChunk[] =>
  contexts.map((context, chunkIndex) => ({ chunkIndex, context }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const routeChunksNode = (state: ReviewState): any => {
  const routed = toChunkList(state.input.diffContexts);
  return {
    chunkRouting: {
      security: routed,
      performance: routed,
      codeQuality: routed
    }
  };
};

const mapWarnings = (outputs: readonly AgentOutput<unknown>[]): string[] =>
  outputs.flatMap((output) =>
    output.warnings?.map((warning) => `${output.agent}[chunk]: ${warning}`) ?? []
  );

const runSecurityNode = async (
  state: ReviewState,
  agents: ReviewGraphAgents
// eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> => {
  const outputs = await Promise.all(
    state.chunkRouting.security.map(async (chunk) => ({
      chunkIndex: chunk.chunkIndex,
      output: await agents.security.run(chunk.context)
    }))
  );
  return {
    securityOutputs: outputs.sort((left, right) => left.chunkIndex - right.chunkIndex),
    warnings: mapWarnings(outputs.map((item) => item.output))
  };
};

const runPerformanceNode = async (
  state: ReviewState,
  agents: ReviewGraphAgents
// eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> => {
  const outputs = await Promise.all(
    state.chunkRouting.performance.map(async (chunk) => ({
      chunkIndex: chunk.chunkIndex,
      output: await agents.performance.run(chunk.context)
    }))
  );
  return {
    performanceOutputs: outputs.sort((left, right) => left.chunkIndex - right.chunkIndex),
    warnings: mapWarnings(outputs.map((item) => item.output))
  };
};

const runCodeQualityNode = async (
  state: ReviewState,
  agents: ReviewGraphAgents
// eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> => {
  const outputs = await Promise.all(
    state.chunkRouting.codeQuality.map(async (chunk) => ({
      chunkIndex: chunk.chunkIndex,
      output: await agents.codeQuality.run(chunk.context)
    }))
  );
  return {
    codeQualityOutputs: outputs.sort((left, right) => left.chunkIndex - right.chunkIndex),
    warnings: mapWarnings(outputs.map((item) => item.output))
  };
};

const summarizeNode = async (
  state: ReviewState,
  agents: ReviewGraphAgents
// eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> => {
  const output = await agents.summarizer.run({
    reviewId: state.input.reviewId,
    eventId: state.input.eventId,
    repositoryFullName: state.input.repositoryFullName,
    pullRequestNumber: state.input.pullRequestNumber,
    agentOutputs: [
      ...state.securityOutputs.map((item) => item.output),
      ...state.performanceOutputs.map((item) => item.output),
      ...state.codeQualityOutputs.map((item) => item.output)
    ]
  });

  return {
    summaryOutput: output,
    warnings: output.warnings?.map((warning) => `summarizer: ${warning}`) ?? []
  };
};

const emitNode = async (
  state: ReviewState,
  options: ReviewGraphOptions
// eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> => {
  if (!state.summaryOutput) {
    throw new Error('Summarizer output is required before emit.');
  }

  const payload: ReviewEmitPayload = {
    reviewId: state.input.reviewId,
    eventId: state.input.eventId,
    repositoryFullName: state.input.repositoryFullName,
    pullRequestNumber: state.input.pullRequestNumber,
    baseSha: state.input.baseSha,
    headSha: state.input.headSha,
    diffHash: state.input.diffHash,
    requestedAt: state.input.requestedAt,
    completedAt: (options.now ?? (() => new Date()))().toISOString(),
    reviewResult: state.summaryOutput.payload.reviewResult,
    markdownSummary: state.summaryOutput.payload.markdownSummary,
    findings: state.summaryOutput.payload.findings,
    agentOutputs: {
      security: state.securityOutputs,
      performance: state.performanceOutputs,
      codeQuality: state.codeQualityOutputs
    }
  };

  const configuredEmitNode =
    options.emitNode ?? (options.emitDependencies ? createReviewEmitNode(options.emitDependencies) : undefined);

  await configuredEmitNode?.(payload, state);

  return {
    emitPayload: payload,
    warnings: configuredEmitNode === undefined ? ['emit: no publisher configured.'] : []
  };
};

const resolveAgents = (overrides: Partial<ReviewGraphAgents> | undefined): ReviewGraphAgents => ({
  security: overrides?.security ?? createSecurityAgent(),
  performance: overrides?.performance ?? createPerformanceAgent(),
  codeQuality: overrides?.codeQuality ?? createCodeQualityAgent(),
  summarizer: overrides?.summarizer ?? createSummarizerAgent()
});

const buildInitialState = (input: ReviewGraphInput): ReviewState => ({
  input,
  chunkRouting: defaultChunkRouting(),
  securityOutputs: [],
  performanceOutputs: [],
  codeQualityOutputs: [],
  summaryOutput: undefined,
  emitPayload: undefined,
  warnings: []
});

export const createReviewOrchestratorGraph = (options: ReviewGraphOptions = {}) => {
  const agents = resolveAgents(options.agents);

  return new StateGraph(ReviewStateAnnotation)
    .addNode('routeChunks', routeChunksNode)
    .addNode('security', (state: ReviewState) => runSecurityNode(state, agents))
    .addNode('performance', (state: ReviewState) => runPerformanceNode(state, agents))
    .addNode('codeQuality', (state: ReviewState) => runCodeQualityNode(state, agents))
    .addNode('summarize', (state: ReviewState) => summarizeNode(state, agents))
    .addNode('emit', (state: ReviewState) => emitNode(state, options))
    .addEdge(START, 'routeChunks')
    .addEdge('routeChunks', 'security')
    .addEdge('routeChunks', 'performance')
    .addEdge('routeChunks', 'codeQuality')
    .addEdge('security', 'summarize')
    .addEdge('performance', 'summarize')
    .addEdge('codeQuality', 'summarize')
    .addEdge('summarize', 'emit')
    .addEdge('emit', END)
    .compile();
};

export const runReviewOrchestrator = async (
  input: ReviewGraphInput,
  options: ReviewGraphOptions = {}
): Promise<ReviewState> => {
  const graph = createReviewOrchestratorGraph(options);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await graph.invoke(buildInitialState(input) as any);
  return result as ReviewState;
};
