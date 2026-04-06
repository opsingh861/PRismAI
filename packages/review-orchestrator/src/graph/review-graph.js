import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { createCodeQualityAgent, createPerformanceAgent, createSecurityAgent, createSummarizerAgent } from '../agents/index.js';
const parseRepositoryFullName = (repositoryFullName) => {
    const [owner = '', ...nameParts] = repositoryFullName.split('/');
    const name = nameParts.join('/');
    return { owner, name };
};
const toDurationMs = (requestedAtIso, completedAtIso) => {
    const requestedAt = Date.parse(requestedAtIso);
    const completedAt = Date.parse(completedAtIso);
    if (Number.isNaN(requestedAt) || Number.isNaN(completedAt)) {
        return undefined;
    }
    return Math.max(0, completedAt - requestedAt);
};
export const createReviewEmitNode = (dependencies) => async (payload, _state) => {
    const messageKey = dependencies.messageKey?.(payload) ?? payload.repositoryFullName;
    const reviewCompletedEvent = {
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
    const analyticsEvent = {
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
                    publishError: reviewPublishError instanceof Error
                        ? reviewPublishError.message
                        : String(reviewPublishError)
                }
                : {}),
            ...(cachePopulateError
                ? {
                    cacheError: cachePopulateError instanceof Error ? cachePopulateError.message : String(cachePopulateError)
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
    const failures = [reviewPublishError, cachePopulateError, analyticsPublishError].filter((failure) => failure !== null);
    if (failures.length > 0) {
        throw new AggregateError(failures, 'Failed to emit review completion side effects.');
    }
};
const defaultChunkRouting = () => ({
    security: [],
    performance: [],
    codeQuality: []
});
const lastValue = () => ({ value: (_prev, next) => next });
const ReviewStateAnnotation = Annotation.Root({
    input: Annotation(),
    chunkRouting: Annotation({
        value: (_prev, next) => next,
        default: defaultChunkRouting
    }),
    securityOutputs: Annotation({
        value: (_prev, next) => next,
        default: () => []
    }),
    performanceOutputs: Annotation({
        value: (_prev, next) => next,
        default: () => []
    }),
    codeQualityOutputs: Annotation({
        value: (_prev, next) => next,
        default: () => []
    }),
    summaryOutput: Annotation({
        value: (_prev, next) => next,
        default: () => undefined
    }),
    emitPayload: Annotation({
        value: (_prev, next) => next,
        default: () => undefined
    }),
    warnings: Annotation({
        reducer: (left, right) => [...left, ...right],
        default: () => []
    })
});
const toChunkList = (contexts) => contexts.map((context, chunkIndex) => ({ chunkIndex, context }));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const routeChunksNode = (state) => {
    const routed = toChunkList(state.input.diffContexts);
    return {
        chunkRouting: {
            security: routed,
            performance: routed,
            codeQuality: routed
        }
    };
};
const mapWarnings = (outputs) => outputs.flatMap((output) => output.warnings?.map((warning) => `${output.agent}[chunk]: ${warning}`) ?? []);
const runSecurityNode = async (state, agents
// eslint-disable-next-line @typescript-eslint/no-explicit-any
) => {
    const outputs = await Promise.all(state.chunkRouting.security.map(async (chunk) => ({
        chunkIndex: chunk.chunkIndex,
        output: await agents.security.run(chunk.context)
    })));
    return {
        securityOutputs: outputs.sort((left, right) => left.chunkIndex - right.chunkIndex),
        warnings: mapWarnings(outputs.map((item) => item.output))
    };
};
const runPerformanceNode = async (state, agents
// eslint-disable-next-line @typescript-eslint/no-explicit-any
) => {
    const outputs = await Promise.all(state.chunkRouting.performance.map(async (chunk) => ({
        chunkIndex: chunk.chunkIndex,
        output: await agents.performance.run(chunk.context)
    })));
    return {
        performanceOutputs: outputs.sort((left, right) => left.chunkIndex - right.chunkIndex),
        warnings: mapWarnings(outputs.map((item) => item.output))
    };
};
const runCodeQualityNode = async (state, agents
// eslint-disable-next-line @typescript-eslint/no-explicit-any
) => {
    const outputs = await Promise.all(state.chunkRouting.codeQuality.map(async (chunk) => ({
        chunkIndex: chunk.chunkIndex,
        output: await agents.codeQuality.run(chunk.context)
    })));
    return {
        codeQualityOutputs: outputs.sort((left, right) => left.chunkIndex - right.chunkIndex),
        warnings: mapWarnings(outputs.map((item) => item.output))
    };
};
const summarizeNode = async (state, agents
// eslint-disable-next-line @typescript-eslint/no-explicit-any
) => {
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
const emitNode = async (state, options
// eslint-disable-next-line @typescript-eslint/no-explicit-any
) => {
    if (!state.summaryOutput) {
        throw new Error('Summarizer output is required before emit.');
    }
    const payload = {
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
    const configuredEmitNode = options.emitNode ?? (options.emitDependencies ? createReviewEmitNode(options.emitDependencies) : undefined);
    await configuredEmitNode?.(payload, state);
    return {
        emitPayload: payload,
        warnings: configuredEmitNode === undefined ? ['emit: no publisher configured.'] : []
    };
};
const resolveAgents = (overrides) => ({
    security: overrides?.security ?? createSecurityAgent(),
    performance: overrides?.performance ?? createPerformanceAgent(),
    codeQuality: overrides?.codeQuality ?? createCodeQualityAgent(),
    summarizer: overrides?.summarizer ?? createSummarizerAgent()
});
const buildInitialState = (input) => ({
    input,
    chunkRouting: defaultChunkRouting(),
    securityOutputs: [],
    performanceOutputs: [],
    codeQualityOutputs: [],
    summaryOutput: undefined,
    emitPayload: undefined,
    warnings: []
});
export const createReviewOrchestratorGraph = (options = {}) => {
    const agents = resolveAgents(options.agents);
    return new StateGraph(ReviewStateAnnotation)
        .addNode('routeChunks', routeChunksNode)
        .addNode('security', (state) => runSecurityNode(state, agents))
        .addNode('performance', (state) => runPerformanceNode(state, agents))
        .addNode('codeQuality', (state) => runCodeQualityNode(state, agents))
        .addNode('summarize', (state) => summarizeNode(state, agents))
        .addNode('emit', (state) => emitNode(state, options))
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
export const runReviewOrchestrator = async (input, options = {}) => {
    const graph = createReviewOrchestratorGraph(options);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await graph.invoke(buildInitialState(input));
    return result;
};
