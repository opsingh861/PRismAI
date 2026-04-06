import type { AgentOutput, DiffContext, LlmClient, ReviewIssueSeverity } from '@prismai/shared';
export type CodeQualityCategory = 'naming' | 'complexity' | 'dry' | 'anti-pattern' | 'dead-code';
export interface CodeQualityFinding {
    path: string;
    line?: number;
    category: CodeQualityCategory;
    severity: ReviewIssueSeverity;
    confidence: number;
    title: string;
    message: string;
    actionableMessage: string;
    evidence?: string;
}
export interface CodeQualityPayload {
    summary: string;
    findings: CodeQualityFinding[];
    model: string;
}
export interface CodeQualityAgentOptions {
    llmClient?: LlmClient;
    env?: NodeJS.ProcessEnv;
    agentName?: string;
    now?: () => Date;
    maxFiles?: number;
    maxPatchCharsPerFile?: number;
}
export interface CodeQualityAgent {
    run(diff: DiffContext): Promise<AgentOutput<CodeQualityPayload>>;
    review(diff: DiffContext): Promise<AgentOutput<CodeQualityPayload>>;
}
export declare const createCodeQualityAgent: (options?: CodeQualityAgentOptions) => CodeQualityAgent;
export declare const buildCodeQualityPrompt: (diff: DiffContext, limits: {
    maxFiles: number;
    maxPatchCharsPerFile: number;
}) => string;
//# sourceMappingURL=code-quality-agent.d.ts.map