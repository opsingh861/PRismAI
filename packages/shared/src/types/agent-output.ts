export type PipelineStage = 'webhook' | 'diff' | 'review' | 'vcs' | 'analytics';

export type AgentStatus = 'success' | 'partial' | 'failed';

export interface AgentOutput<TPayload = unknown> {
  stage: PipelineStage;
  agent: string;
  status: AgentStatus;
  eventId: string;
  payload: TPayload;
  warnings?: string[];
  errorMessage?: string;
  startedAt: string;
  completedAt: string;
}
