import type { TypedProducer } from '@prismai/event-bus';
import type { AgentOutput, AnalyticsEvent, DiffContext, ReviewCache, ReviewCompletedCacheEnvelope, ReviewResult } from '@prismai/shared';
import { type CodeQualityAgent, type CodeQualityPayload, type PerformanceAgent, type PerformanceAgentPayload, type SecurityAgent, type SecurityAgentPayload, type SummarizerAgent, type SummarizerAgentPayload } from '../agents/index.js';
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
export declare const createReviewEmitNode: (dependencies: ReviewEmitNodeDependencies) => (payload: ReviewEmitPayload, _state: ReviewState) => Promise<void>;
export declare const createReviewOrchestratorGraph: (options?: ReviewGraphOptions) => import("@langchain/langgraph").CompiledStateGraph<import("@langchain/langgraph").StateType<{
    input: import("@langchain/langgraph").LastValue<ReviewGraphInput>;
    chunkRouting: import("@langchain/langgraph").BinaryOperatorAggregate<ChunkRouting, ChunkRouting>;
    securityOutputs: import("@langchain/langgraph").BinaryOperatorAggregate<AgentChunkOutput<SecurityAgentPayload>[], AgentChunkOutput<SecurityAgentPayload>[]>;
    performanceOutputs: import("@langchain/langgraph").BinaryOperatorAggregate<AgentChunkOutput<PerformanceAgentPayload>[], AgentChunkOutput<PerformanceAgentPayload>[]>;
    codeQualityOutputs: import("@langchain/langgraph").BinaryOperatorAggregate<AgentChunkOutput<CodeQualityPayload>[], AgentChunkOutput<CodeQualityPayload>[]>;
    summaryOutput: import("@langchain/langgraph").BinaryOperatorAggregate<AgentOutput<SummarizerAgentPayload> | undefined, AgentOutput<SummarizerAgentPayload> | undefined>;
    emitPayload: import("@langchain/langgraph").BinaryOperatorAggregate<ReviewEmitPayload | undefined, ReviewEmitPayload | undefined>;
    warnings: import("@langchain/langgraph").BinaryOperatorAggregate<string[], string[]>;
}>, import("@langchain/langgraph").UpdateType<{
    input: import("@langchain/langgraph").LastValue<ReviewGraphInput>;
    chunkRouting: import("@langchain/langgraph").BinaryOperatorAggregate<ChunkRouting, ChunkRouting>;
    securityOutputs: import("@langchain/langgraph").BinaryOperatorAggregate<AgentChunkOutput<SecurityAgentPayload>[], AgentChunkOutput<SecurityAgentPayload>[]>;
    performanceOutputs: import("@langchain/langgraph").BinaryOperatorAggregate<AgentChunkOutput<PerformanceAgentPayload>[], AgentChunkOutput<PerformanceAgentPayload>[]>;
    codeQualityOutputs: import("@langchain/langgraph").BinaryOperatorAggregate<AgentChunkOutput<CodeQualityPayload>[], AgentChunkOutput<CodeQualityPayload>[]>;
    summaryOutput: import("@langchain/langgraph").BinaryOperatorAggregate<AgentOutput<SummarizerAgentPayload> | undefined, AgentOutput<SummarizerAgentPayload> | undefined>;
    emitPayload: import("@langchain/langgraph").BinaryOperatorAggregate<ReviewEmitPayload | undefined, ReviewEmitPayload | undefined>;
    warnings: import("@langchain/langgraph").BinaryOperatorAggregate<string[], string[]>;
}>, "security" | "performance" | "codeQuality" | "__start__" | "routeChunks" | "summarize" | "emit", {
    input: import("@langchain/langgraph").LastValue<ReviewGraphInput>;
    chunkRouting: import("@langchain/langgraph").BinaryOperatorAggregate<ChunkRouting, ChunkRouting>;
    securityOutputs: import("@langchain/langgraph").BinaryOperatorAggregate<AgentChunkOutput<SecurityAgentPayload>[], AgentChunkOutput<SecurityAgentPayload>[]>;
    performanceOutputs: import("@langchain/langgraph").BinaryOperatorAggregate<AgentChunkOutput<PerformanceAgentPayload>[], AgentChunkOutput<PerformanceAgentPayload>[]>;
    codeQualityOutputs: import("@langchain/langgraph").BinaryOperatorAggregate<AgentChunkOutput<CodeQualityPayload>[], AgentChunkOutput<CodeQualityPayload>[]>;
    summaryOutput: import("@langchain/langgraph").BinaryOperatorAggregate<AgentOutput<SummarizerAgentPayload> | undefined, AgentOutput<SummarizerAgentPayload> | undefined>;
    emitPayload: import("@langchain/langgraph").BinaryOperatorAggregate<ReviewEmitPayload | undefined, ReviewEmitPayload | undefined>;
    warnings: import("@langchain/langgraph").BinaryOperatorAggregate<string[], string[]>;
}, {
    input: import("@langchain/langgraph").LastValue<ReviewGraphInput>;
    chunkRouting: import("@langchain/langgraph").BinaryOperatorAggregate<ChunkRouting, ChunkRouting>;
    securityOutputs: import("@langchain/langgraph").BinaryOperatorAggregate<AgentChunkOutput<SecurityAgentPayload>[], AgentChunkOutput<SecurityAgentPayload>[]>;
    performanceOutputs: import("@langchain/langgraph").BinaryOperatorAggregate<AgentChunkOutput<PerformanceAgentPayload>[], AgentChunkOutput<PerformanceAgentPayload>[]>;
    codeQualityOutputs: import("@langchain/langgraph").BinaryOperatorAggregate<AgentChunkOutput<CodeQualityPayload>[], AgentChunkOutput<CodeQualityPayload>[]>;
    summaryOutput: import("@langchain/langgraph").BinaryOperatorAggregate<AgentOutput<SummarizerAgentPayload> | undefined, AgentOutput<SummarizerAgentPayload> | undefined>;
    emitPayload: import("@langchain/langgraph").BinaryOperatorAggregate<ReviewEmitPayload | undefined, ReviewEmitPayload | undefined>;
    warnings: import("@langchain/langgraph").BinaryOperatorAggregate<string[], string[]>;
}, import("@langchain/langgraph").StateDefinition>;
export declare const runReviewOrchestrator: (input: ReviewGraphInput, options?: ReviewGraphOptions) => Promise<ReviewState>;
//# sourceMappingURL=review-graph.d.ts.map