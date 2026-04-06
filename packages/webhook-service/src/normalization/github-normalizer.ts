import {
  type WebhookEvent,
  type WebhookEventBase,
  type WebhookPullRequest,
  type WebhookPullRequestEvent,
  type WebhookPushCommit,
  type WebhookPushEvent,
  type WebhookRepository
} from '@prismai/shared';

type UnknownRecord = Record<string, unknown>;

interface GitHubUser {
  login?: string;
}

interface GitHubRepositoryPayload {
  id?: number;
  name?: string;
  full_name?: string;
  default_branch?: string;
  owner?: GitHubUser;
}

interface GitHubPullRequestRefPayload {
  sha?: string;
  ref?: string;
}

interface GitHubPullRequestPayload {
  id?: number;
  number?: number;
  title?: string;
  body?: string | null;
  draft?: boolean;
  state?: 'open' | 'closed';
  user?: GitHubUser;
  html_url?: string;
  base?: GitHubPullRequestRefPayload;
  head?: GitHubPullRequestRefPayload;
}

interface GitHubCommitPayload {
  id?: string;
  message?: string;
  timestamp?: string;
  author?: {
    name?: string;
  };
}

interface GitHubSenderPayload {
  login?: string;
}

interface GitHubInstallationPayload {
  id?: number;
}

interface GitHubPushPayload {
  ref?: string;
  before?: string;
  after?: string;
  forced?: boolean;
  repository?: GitHubRepositoryPayload;
  commits?: GitHubCommitPayload[];
  sender?: GitHubSenderPayload;
  installation?: GitHubInstallationPayload;
}

interface GitHubPullRequestEventPayload {
  action?: string;
  forced?: boolean;
  repository?: GitHubRepositoryPayload;
  pull_request?: GitHubPullRequestPayload;
  sender?: GitHubSenderPayload;
  installation?: GitHubInstallationPayload;
}

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

const asNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const asBoolean = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;

const toRepository = (value: unknown): WebhookRepository => {
  if (!isRecord(value)) {
    throw new Error('Missing or invalid repository payload.');
  }

  const repository = value as GitHubRepositoryPayload;
  const owner = asString(repository.owner?.login);

  const id = asNumber(repository.id);
  const name = asString(repository.name);
  const fullName = asString(repository.full_name);
  const defaultBranch = asString(repository.default_branch);

  if (
    id === undefined ||
    name === undefined ||
    fullName === undefined ||
    defaultBranch === undefined ||
    owner === undefined
  ) {
    throw new Error('Repository payload is missing required fields.');
  }

  return {
    id,
    owner,
    name,
    fullName,
    defaultBranch
  };
};

const toPullRequest = (value: unknown): WebhookPullRequest => {
  if (!isRecord(value)) {
    throw new Error('Missing or invalid pull_request payload.');
  }

  const pullRequest = value as GitHubPullRequestPayload;
  const id = asNumber(pullRequest.id);
  const number = asNumber(pullRequest.number);
  const title = asString(pullRequest.title);
  const state = pullRequest.state;
  const author = asString(pullRequest.user?.login);
  const url = asString(pullRequest.html_url);
  const baseSha = asString(pullRequest.base?.sha);
  const baseRef = asString(pullRequest.base?.ref);
  const headSha = asString(pullRequest.head?.sha);
  const headRef = asString(pullRequest.head?.ref);

  if (
    id === undefined ||
    number === undefined ||
    title === undefined ||
    author === undefined ||
    url === undefined ||
    baseSha === undefined ||
    baseRef === undefined ||
    headSha === undefined ||
    headRef === undefined ||
    (state !== 'open' && state !== 'closed')
  ) {
    throw new Error('pull_request payload is missing required fields.');
  }

  const normalized: WebhookPullRequest = {
    id,
    number,
    title,
    draft: pullRequest.draft === true,
    state,
    author,
    url,
    base: {
      sha: baseSha,
      ref: baseRef
    },
    head: {
      sha: headSha,
      ref: headRef
    }
  };

  if (typeof pullRequest.body === 'string') {
    normalized.body = pullRequest.body;
  }

  return normalized;
};

const toPushCommits = (value: unknown): WebhookPushCommit[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((item) => {
    if (!isRecord(item)) {
      return [];
    }

    const commit = item as GitHubCommitPayload;
    const id = asString(commit.id);
    const message = asString(commit.message);

    if (id === undefined || message === undefined) {
      return [];
    }

    const normalized: WebhookPushCommit = {
      id,
      message
    };
    const timestamp = asString(commit.timestamp);
    const authorName = asString(commit.author?.name);
    if (timestamp !== undefined) {
      normalized.timestamp = timestamp;
    }
    if (authorName !== undefined) {
      normalized.authorName = authorName;
    }

    return [normalized];
  });
};

const withCommonFields = (
  payload: { repository?: unknown; sender?: GitHubSenderPayload; installation?: GitHubInstallationPayload },
  eventType: WebhookEvent['eventType'],
  action: string,
  deliveryId: string,
  receivedAt: string
): Omit<WebhookEventBase, never> => {
  const normalized: WebhookEventBase = {
    eventId: deliveryId,
    provider: 'github',
    eventType,
    action,
    deliveryId,
    receivedAt,
    repository: toRepository(payload.repository)
  };

  const sender = asString(payload.sender?.login);
  if (sender !== undefined) {
    normalized.sender = sender;
  }

  const installationId = asNumber(payload.installation?.id);
  if (installationId !== undefined) {
    normalized.installationId = installationId;
  }

  return normalized;
};

const normalizePushEvent = (
  payload: GitHubPushPayload,
  deliveryId: string,
  receivedAt: string
): WebhookPushEvent => {
  const ref = asString(payload.ref);
  const before = asString(payload.before);
  const after = asString(payload.after);

  if (ref === undefined || before === undefined || after === undefined) {
    throw new Error('Push payload is missing required fields.');
  }

  return {
    ...withCommonFields(payload, 'push', 'pushed', deliveryId, receivedAt),
    eventType: 'push' as const,
    ref,
    before,
    after,
    forced: asBoolean(payload.forced) ?? false,
    commits: toPushCommits(payload.commits)
  } as WebhookPushEvent;
};

const normalizePullRequestEvent = (
  payload: GitHubPullRequestEventPayload,
  deliveryId: string,
  receivedAt: string
): WebhookPullRequestEvent => {
  const action = asString(payload.action);
  const forced = asBoolean(payload.forced);
  if (action === undefined) {
    throw new Error('pull_request payload is missing action.');
  }

  return {
    ...withCommonFields(payload, 'pull_request', action, deliveryId, receivedAt),
    eventType: 'pull_request' as const,
    ...(forced !== undefined ? { forced } : {}),
    pullRequest: toPullRequest(payload.pull_request)
  } as WebhookPullRequestEvent;
};

export const normalizeGitHubWebhookEvent = (
  eventName: string,
  payload: unknown,
  deliveryId: string,
  receivedAt: string
): WebhookEvent => {
  if (!isRecord(payload)) {
    throw new Error('Webhook payload must be a JSON object.');
  }

  if (eventName === 'push') {
    return normalizePushEvent(payload as GitHubPushPayload, deliveryId, receivedAt);
  }

  if (eventName === 'pull_request') {
    return normalizePullRequestEvent(payload as GitHubPullRequestEventPayload, deliveryId, receivedAt);
  }

  throw new Error(`Unsupported GitHub event '${eventName}'.`);
};
