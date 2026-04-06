import { type AgentOutput, type DiffContext, type LlmClient, type ReviewIssueSeverity } from '@prismai/shared';
export type SecurityFindingCategory = 'owasp' | 'secret' | 'injection' | 'cve_hint';
export interface SecurityFinding {
    path: string;
    line?: number;
    severity: ReviewIssueSeverity;
    title: string;
    message: string;
    suggestion?: string;
    category: SecurityFindingCategory;
    owaspCategory?: string;
    riskScore: number;
    rationale: string;
    remediation: string;
    evidence: string;
    source: 'heuristic' | 'llm';
}
export interface SecurityAgentPayload {
    findings: SecurityFinding[];
    thresholds: {
        minRiskScore: number;
        maxFindings: number;
    };
    promptVersion: string;
}
export interface SecurityAgentThresholds {
    minRiskScore?: number;
    maxFindings?: number;
    maxPatchLinesForLlm?: number;
}
export interface SecurityAgentPrompts {
    promptVersion?: string;
    systemPrompt?: string;
    userPromptPreamble?: string;
}
export interface SecurityAgentOptions {
    llmClient?: LlmClient;
    env?: NodeJS.ProcessEnv;
    includeLlmAnalysis?: boolean;
    thresholds?: SecurityAgentThresholds;
    prompts?: SecurityAgentPrompts;
}
export interface SecurityAgent {
    run(context: DiffContext): Promise<AgentOutput<SecurityAgentPayload>>;
}
export declare const createSecurityAgent: (options?: SecurityAgentOptions) => SecurityAgent;
//# sourceMappingURL=security-agent.d.ts.map