import type { PipelineStage } from './agent-output.js';

export type AnalyticsEventName =
  | 'webhook.received'
  | 'diff.extracted'
  | 'review.completed'
  | 'vcs.comment.created'
  | 'pipeline.failed';

export type AnalyticsOutcome = 'success' | 'failure' | 'skipped';

export interface AnalyticsEvent {
  eventId: string;
  name: AnalyticsEventName;
  stage: PipelineStage;
  occurredAt: string;
  repositoryFullName: string;
  pullRequestNumber: number;
  outcome: AnalyticsOutcome;
  durationMs?: number;
  metadata?: Record<string, string | number | boolean | null>;
}
