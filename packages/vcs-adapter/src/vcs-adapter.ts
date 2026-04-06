export type VCSProvider = 'github' | 'gitlab' | 'bitbucket' | (string & {});

export interface VCSRepositoryRef {
  owner: string;
  name: string;
}

export interface VCSChangeRequestRef {
  number: number;
}

export interface VCSInlineCommentLocation {
  path: string;
  line: number;
  side?: 'left' | 'right';
  startLine?: number;
  startSide?: 'left' | 'right';
  commitSha?: string;
}

export interface PostInlineCommentRequest {
  provider: VCSProvider;
  repository: VCSRepositoryRef;
  changeRequest: VCSChangeRequestRef;
  body: string;
  location: VCSInlineCommentLocation;
  inReplyToId?: string;
}

export interface PostInlineCommentResponse {
  provider: VCSProvider;
  commentId: string;
  url?: string;
}

export interface PostSummaryCommentRequest {
  provider: VCSProvider;
  repository: VCSRepositoryRef;
  changeRequest: VCSChangeRequestRef;
  body: string;
}

export interface PostSummaryCommentResponse {
  provider: VCSProvider;
  commentId: string;
  url?: string;
}

export type VCSCheckStatus = 'queued' | 'in_progress' | 'completed';

export type VCSCheckConclusion =
  | 'success'
  | 'failure'
  | 'neutral'
  | 'cancelled'
  | 'timed_out'
  | 'action_required'
  | 'skipped';

export interface UpdateCheckStatusRequest {
  provider: VCSProvider;
  repository: VCSRepositoryRef;
  changeRequest: VCSChangeRequestRef;
  headSha: string;
  checkName: string;
  status: VCSCheckStatus;
  conclusion?: VCSCheckConclusion;
  detailsUrl?: string;
  summary?: string;
  externalId?: string;
}

export interface UpdateCheckStatusResponse {
  provider: VCSProvider;
  checkId: string;
  url?: string;
}

export interface VCSAdapter {
  postInlineComment(request: PostInlineCommentRequest): Promise<PostInlineCommentResponse>;
  postSummaryComment(request: PostSummaryCommentRequest): Promise<PostSummaryCommentResponse>;
  updateCheckStatus(request: UpdateCheckStatusRequest): Promise<UpdateCheckStatusResponse>;
}
