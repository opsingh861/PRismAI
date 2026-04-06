export type PullRequestCommentSide = 'LEFT' | 'RIGHT';

export interface PRComment {
  eventId: string;
  repositoryFullName: string;
  pullRequestNumber: number;
  body: string;
  path?: string;
  line?: number;
  side?: PullRequestCommentSide;
  commitSha?: string;
  inReplyToId?: number;
}
