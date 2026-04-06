import { type AgentOutput, type DiffContext, type LlmClient, type ReviewIssue, type ReviewTokenUsage } from '@prismai/shared';
export type PerformanceCategory = 'n_plus_one_query' | 'memory_leak' | 'quadratic_hotspot' | 'missing_pagination';
export type PerformanceImpact = 'low' | 'medium' | 'high' | 'critical';
export type PerformanceFinding = Omit<ReviewIssue, 'suggestion'> & {
    category: PerformanceCategory;
    performanceImpact: PerformanceImpact;
    suggestion: string;
};
export interface PerformanceAgentPayload {
    repositoryFullName: string;
    pullRequestNumber: number;
    summary: string;
    findings: PerformanceFinding[];
    model: string;
    tokenUsage: ReviewTokenUsage;
}
export interface PerformancePromptOptions {
    temperature?: number;
    topP?: number;
    maxTokens?: number;
    stop?: readonly string[];
    maxFiles?: number;
    maxPatchCharacters?: number;
}
export interface PerformancePromptContext {
    diffContext: DiffContext;
    files: Array<{
        path: string;
        changeType: DiffContext['files'][number]['changeType'];
        additions: number;
        deletions: number;
        patch: string;
    }>;
}
export interface PerformanceAgentOptions {
    llmClient?: LlmClient;
    env?: NodeJS.ProcessEnv;
    agentName?: string;
    systemPrompt?: string;
    userPromptTemplate?: (context: PerformancePromptContext) => string;
    promptOptions?: PerformancePromptOptions;
    now?: () => Date;
}
export declare class PerformanceAgent {
    private readonly llmClient;
    private readonly agentName;
    private readonly systemPrompt;
    private readonly userPromptTemplate;
    private readonly promptOptions;
    private readonly now;
    constructor(options?: PerformanceAgentOptions);
    run(diffContext: DiffContext): Promise<AgentOutput<PerformanceAgentPayload>>;
    private buildPromptContext;
}
export declare const createPerformanceAgent: (options?: PerformanceAgentOptions) => PerformanceAgent;
//# sourceMappingURL=performance-agent.d.ts.map