export interface WebhookRepository {
  id: number;
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
}

export interface WebhookPullRequestRef {
  sha: string;
  ref: string;
}

export interface WebhookPullRequest {
  id: number;
  number: number;
  title: string;
  body?: string;
  draft: boolean;
  state: 'open' | 'closed';
  author: string;
  url: string;
  base: WebhookPullRequestRef;
  head: WebhookPullRequestRef;
}

export interface WebhookPushCommit {
  id: string;
  message: string;
  timestamp?: string;
  authorName?: string;
}

export interface WebhookEventBase {
  eventId: string;
  provider: 'github';
  eventType: 'push' | 'pull_request';
  action: string;
  deliveryId: string;
  receivedAt: string;
  repository: WebhookRepository;
  installationId?: number;
  sender?: string;
}

export interface WebhookPushEvent extends WebhookEventBase {
  eventType: 'push';
  ref: string;
  before: string;
  after: string;
  forced: boolean;
  commits: WebhookPushCommit[];
}

export interface WebhookPullRequestEvent extends WebhookEventBase {
  eventType: 'pull_request';
  forced?: boolean;
  pullRequest: WebhookPullRequest;
}

export type WebhookEvent = WebhookPushEvent | WebhookPullRequestEvent;
