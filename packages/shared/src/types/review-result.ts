export type ReviewDecision = 'approve' | 'comment' | 'request_changes';

export type ReviewIssueSeverity = 'info' | 'warning' | 'error';

export interface ReviewIssue {
  path: string;
  line?: number;
  severity: ReviewIssueSeverity;
  title: string;
  message: string;
  suggestion?: string;
}

export interface ReviewTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ReviewResult {
  reviewId: string;
  eventId: string;
  repositoryFullName: string;
  pullRequestNumber: number;
  decision: ReviewDecision;
  summary: string;
  issues: ReviewIssue[];
  model: string;
  latencyMs: number;
  tokenUsage?: ReviewTokenUsage;
  createdAt: string;
}
