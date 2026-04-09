import type { AgentOutput, ReviewIssue, ReviewResult } from '@prismai/shared';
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
export declare class SummarizerAgent {
    private readonly agentName;
    private readonly model;
    private readonly maxSummaryFindings;
    private readonly now;
    constructor(options?: SummarizerAgentOptions);
    run(input: SummarizerAgentInput): Promise<AgentOutput<SummarizerAgentPayload>>;
}
export declare const createSummarizerAgent: (options?: SummarizerAgentOptions) => SummarizerAgent;
//# sourceMappingURL=summarizer-agent.d.ts.map