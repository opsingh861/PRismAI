import { createAppAuth } from '@octokit/auth-app';
import { Octokit } from '@octokit/core';
import { getEnv } from '@prismai/shared';

import type {
  PostInlineCommentRequest,
  PostInlineCommentResponse,
  PostSummaryCommentRequest,
  PostSummaryCommentResponse,
  UpdateCheckStatusRequest,
  UpdateCheckStatusResponse,
  VCSAdapter
} from '../vcs-adapter.js';

type GitHubSide = 'LEFT' | 'RIGHT';

interface GitHubCommentResponse {
  id: number | string;
  html_url?: string;
}

interface GitHubCheckRunResponse {
  id: number | string;
  html_url?: string;
}

interface GitHubCheckRunListResponse {
  check_runs: Array<{
    id: number | string;
    name: string;
    external_id?: string;
  }>;
}

interface GitHubApiResponse<T> {
  data: T;
}

export interface GitHubApiClient {
  request<T>(route: string, parameters?: Record<string, unknown>): Promise<GitHubApiResponse<T>>;
}

export interface GitHubAdapterOptions {
  client?: GitHubApiClient;
  maxRetries?: number;
  initialRetryDelayMs?: number;
  sleep?: (milliseconds: number) => Promise<void>;
}

interface GitHubApiErrorLike {
  message?: string;
  status?: number;
  response?: {
    headers?: Record<string, string | number | undefined>;
    data?: unknown;
  };
}

const DEFAULT_RETRY_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 60_000;

const normalizePrivateKey = (value: string): string => value.replace(/\\n/g, '\n');
const defaultSleep = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const toGitHubSide = (side: 'left' | 'right' | undefined): GitHubSide =>
  side === 'left' ? 'LEFT' : 'RIGHT';

const ensureGitHubProvider = (provider: string): void => {
  if (provider !== 'github') {
    throw new Error(`GitHubAdapter only supports provider "github", received "${provider}".`);
  }
};

const parseRetryAfterSeconds = (value: string | number | undefined): number | undefined => {
  if (value === undefined) {
    return undefined;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return undefined;
  }

  return parsed;
};

const parseRateLimitResetDelayMs = (value: string | number | undefined): number | undefined => {
  if (value === undefined) {
    return undefined;
  }

  const resetEpochSeconds = Number(value);
  if (!Number.isFinite(resetEpochSeconds)) {
    return undefined;
  }

  const delayMs = Math.ceil(resetEpochSeconds * 1_000 - Date.now());
  return delayMs > 0 ? delayMs : 0;
};

const parseErrorMessage = (error: GitHubApiErrorLike): string => {
  if (typeof error.message === 'string') {
    return error.message;
  }

  const responseData = error.response?.data;
  if (
    responseData &&
    typeof responseData === 'object' &&
    'message' in responseData &&
    typeof responseData.message === 'string'
  ) {
    return responseData.message;
  }

  return 'Unknown GitHub API error';
};

const isRateLimitOrAbuseError = (error: GitHubApiErrorLike): boolean => {
  const status = error.status;
  const headers = error.response?.headers ?? {};
  const message = parseErrorMessage(error).toLowerCase();
  const remaining = headers['x-ratelimit-remaining'];

  if (status === 429) {
    return true;
  }

  if (status !== 403) {
    return false;
  }

  if (String(remaining) === '0') {
    return true;
  }

  return (
    message.includes('rate limit exceeded') ||
    message.includes('secondary rate limit') ||
    message.includes('abuse detection')
  );
};

const computeRetryDelayMs = (
  error: GitHubApiErrorLike,
  attempt: number,
  initialRetryDelayMs: number
): number => {
  const headers = error.response?.headers ?? {};
  const retryAfterSeconds = parseRetryAfterSeconds(headers['retry-after']);
  if (retryAfterSeconds !== undefined) {
    return Math.min(retryAfterSeconds * 1_000, MAX_RETRY_DELAY_MS);
  }

  const resetDelayMs = parseRateLimitResetDelayMs(headers['x-ratelimit-reset']);
  if (resetDelayMs !== undefined) {
    return Math.min(resetDelayMs, MAX_RETRY_DELAY_MS);
  }

  return Math.min(initialRetryDelayMs * 2 ** attempt, MAX_RETRY_DELAY_MS);
};

const ensureCommentId = (value: string): number => {
  const numericValue = Number(value);
  if (!Number.isInteger(numericValue) || numericValue <= 0) {
    throw new Error(`GitHub comment reply id "${value}" is invalid.`);
  }

  return numericValue;
};

class GitHubAdapter implements VCSAdapter {
  private readonly maxRetries: number;
  private readonly initialRetryDelayMs: number;
  private readonly sleep: (milliseconds: number) => Promise<void>;

  public constructor(
    private readonly client: GitHubApiClient,
    options: Pick<GitHubAdapterOptions, 'maxRetries' | 'initialRetryDelayMs' | 'sleep'>
  ) {
    this.maxRetries = options.maxRetries ?? DEFAULT_RETRY_ATTEMPTS;
    this.initialRetryDelayMs = options.initialRetryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
    this.sleep = options.sleep ?? defaultSleep;
  }

  public async postInlineComment(
    request: PostInlineCommentRequest
  ): Promise<PostInlineCommentResponse> {
    ensureGitHubProvider(request.provider);

    const baseRequest = {
      owner: request.repository.owner,
      repo: request.repository.name,
      pull_number: request.changeRequest.number,
      body: request.body
    };

    const payload = request.inReplyToId
      ? {
          ...baseRequest,
          in_reply_to: ensureCommentId(request.inReplyToId)
        }
      : {
          ...baseRequest,
          commit_id: request.location.commitSha,
          path: request.location.path,
          line: request.location.line,
          side: toGitHubSide(request.location.side),
          ...(request.location.startLine !== undefined ? { start_line: request.location.startLine } : {}),
          ...(request.location.startSide !== undefined
            ? { start_side: toGitHubSide(request.location.startSide) }
            : {})
        };

    if (!request.inReplyToId && !request.location.commitSha) {
      throw new Error('GitHub inline comments require location.commitSha when creating a new thread.');
    }

    const response = await this.requestWithRetry<GitHubCommentResponse>(
      'POST /repos/{owner}/{repo}/pulls/{pull_number}/comments',
      payload
    );

    return {
      provider: 'github',
      commentId: String(response.id),
      ...(response.html_url ? { url: response.html_url } : {})
    };
  }

  public async postSummaryComment(
    request: PostSummaryCommentRequest
  ): Promise<PostSummaryCommentResponse> {
    ensureGitHubProvider(request.provider);

    const response = await this.requestWithRetry<GitHubCommentResponse>(
      'POST /repos/{owner}/{repo}/issues/{issue_number}/comments',
      {
        owner: request.repository.owner,
        repo: request.repository.name,
        issue_number: request.changeRequest.number,
        body: request.body
      }
    );

    return {
      provider: 'github',
      commentId: String(response.id),
      ...(response.html_url ? { url: response.html_url } : {})
    };
  }

  public async updateCheckStatus(
    request: UpdateCheckStatusRequest
  ): Promise<UpdateCheckStatusResponse> {
    ensureGitHubProvider(request.provider);

    const existingCheck = await this.findExistingCheckRun(request);
    const payload = this.buildCheckRunPayload(request);

    const response = existingCheck
      ? await this.requestWithRetry<GitHubCheckRunResponse>(
          'PATCH /repos/{owner}/{repo}/check-runs/{check_run_id}',
          {
            owner: request.repository.owner,
            repo: request.repository.name,
            check_run_id: existingCheck.id,
            ...payload
          }
        )
      : await this.requestWithRetry<GitHubCheckRunResponse>('POST /repos/{owner}/{repo}/check-runs', {
          owner: request.repository.owner,
          repo: request.repository.name,
          ...payload
        });

    return {
      provider: 'github',
      checkId: String(response.id),
      ...(response.html_url ? { url: response.html_url } : {})
    };
  }

  private async findExistingCheckRun(
    request: UpdateCheckStatusRequest
  ): Promise<{ id: number | string } | undefined> {
    const result = await this.requestWithRetry<GitHubCheckRunListResponse>(
      'GET /repos/{owner}/{repo}/commits/{ref}/check-runs',
      {
        owner: request.repository.owner,
        repo: request.repository.name,
        ref: request.headSha,
        check_name: request.checkName
      }
    );

    if (!Array.isArray(result.check_runs)) {
      return undefined;
    }

    if (request.externalId) {
      const match = result.check_runs.find((checkRun) => checkRun.external_id === request.externalId);
      if (match) {
        return match;
      }
    }

    return result.check_runs.find((checkRun) => checkRun.name === request.checkName);
  }

  private buildCheckRunPayload(request: UpdateCheckStatusRequest): Record<string, unknown> {
    if (request.status === 'completed' && !request.conclusion) {
      throw new Error('GitHub completed check runs require a conclusion.');
    }

    const basePayload: Record<string, unknown> = {
      name: request.checkName,
      head_sha: request.headSha,
      status: request.status,
      ...(request.detailsUrl ? { details_url: request.detailsUrl } : {}),
      ...(request.externalId ? { external_id: request.externalId } : {})
    };

    if (request.status === 'completed') {
      basePayload.conclusion = request.conclusion;
      basePayload.completed_at = new Date().toISOString();
    }

    if (request.summary || request.status === 'completed') {
      basePayload.output = {
        title: request.checkName,
        summary: request.summary ?? 'No summary provided.'
      };
    }

    return basePayload;
  }

  private async requestWithRetry<T>(
    route: string,
    parameters: Record<string, unknown>
  ): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const response = await this.client.request<T>(route, parameters);
        return response.data;
      } catch (unknownError) {
        const error = unknownError as GitHubApiErrorLike;
        if (!isRateLimitOrAbuseError(error) || attempt >= this.maxRetries) {
          throw new Error(
            `GitHub API request failed for "${route}": ${parseErrorMessage(error)}`,
            unknownError instanceof Error ? { cause: unknownError } : undefined
          );
        }

        const delayMs = computeRetryDelayMs(error, attempt, this.initialRetryDelayMs);
        await this.sleep(delayMs);
      }
    }
  }
}

export const createGitHubAdapter = (options: GitHubAdapterOptions = {}): VCSAdapter => {
  if (options.client) {
    return new GitHubAdapter(options.client, options);
  }

  const env = getEnv();
  const octokit = new Octokit({
    authStrategy: createAppAuth,
    auth: {
      appId: env.GITHUB_APP_ID,
      privateKey: normalizePrivateKey(env.GITHUB_APP_PRIVATE_KEY),
      installationId: env.GITHUB_INSTALLATION_ID
    }
  });

  return new GitHubAdapter(octokit as GitHubApiClient, options);
};
