import { describe, expect, it, vi } from 'vitest';

import { createGitHubAdapter, type GitHubApiClient } from './github.js';

const repository = { owner: 'octo', name: 'hello-world' };

describe('GitHubAdapter', () => {
  it('maps inline comment requests to pull review comments', async () => {
    const requestMock = vi.fn().mockResolvedValue({
      data: { id: 321, html_url: 'https://example.test/comment/321' }
    });
    const client: GitHubApiClient = { request: requestMock as GitHubApiClient['request'] };

    const adapter = createGitHubAdapter({ client });

    await expect(
      adapter.postInlineComment({
        provider: 'github',
        repository,
        changeRequest: { number: 42 },
        body: 'Looks good.',
        location: {
          path: 'src/index.ts',
          line: 8,
          side: 'right',
          startLine: 7,
          startSide: 'left',
          commitSha: 'abc123'
        }
      })
    ).resolves.toEqual({
      provider: 'github',
      commentId: '321',
      url: 'https://example.test/comment/321'
    });

    expect(requestMock).toHaveBeenCalledWith('POST /repos/{owner}/{repo}/pulls/{pull_number}/comments', {
      owner: 'octo',
      repo: 'hello-world',
      pull_number: 42,
      body: 'Looks good.',
      commit_id: 'abc123',
      path: 'src/index.ts',
      line: 8,
      side: 'RIGHT',
      start_line: 7,
      start_side: 'LEFT'
    });
  });

  it('maps summary comments to issue comments endpoint', async () => {
    const requestMock = vi.fn().mockResolvedValue({
      data: { id: 99, html_url: 'https://example.test/issue-comment/99' }
    });
    const client: GitHubApiClient = { request: requestMock as GitHubApiClient['request'] };

    const adapter = createGitHubAdapter({ client });

    await expect(
      adapter.postSummaryComment({
        provider: 'github',
        repository,
        changeRequest: { number: 17 },
        body: 'Automated review summary.'
      })
    ).resolves.toEqual({
      provider: 'github',
      commentId: '99',
      url: 'https://example.test/issue-comment/99'
    });

    expect(requestMock).toHaveBeenCalledWith(
      'POST /repos/{owner}/{repo}/issues/{issue_number}/comments',
      {
        owner: 'octo',
        repo: 'hello-world',
        issue_number: 17,
        body: 'Automated review summary.'
      }
    );
  });

  it('updates an existing check run when check name already exists', async () => {
    const requestMock = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          check_runs: [{ id: 7, name: 'PRismAI', external_id: 'run-1' }]
        }
      })
      .mockResolvedValueOnce({
        data: { id: 7, html_url: 'https://example.test/check/7' }
      });
    const client: GitHubApiClient = { request: requestMock as GitHubApiClient['request'] };

    const adapter = createGitHubAdapter({ client });

    await expect(
      adapter.updateCheckStatus({
        provider: 'github',
        repository,
        changeRequest: { number: 12 },
        headSha: 'head-sha-1',
        checkName: 'PRismAI',
        status: 'in_progress',
        externalId: 'run-1',
        summary: 'Analyzing changes.'
      })
    ).resolves.toEqual({
      provider: 'github',
      checkId: '7',
      url: 'https://example.test/check/7'
    });

    expect(requestMock).toHaveBeenNthCalledWith(
      1,
      'GET /repos/{owner}/{repo}/commits/{ref}/check-runs',
      expect.objectContaining({
        owner: 'octo',
        repo: 'hello-world',
        ref: 'head-sha-1',
        check_name: 'PRismAI'
      })
    );
    expect(requestMock).toHaveBeenNthCalledWith(
      2,
      'PATCH /repos/{owner}/{repo}/check-runs/{check_run_id}',
      expect.objectContaining({
        owner: 'octo',
        repo: 'hello-world',
        check_run_id: 7,
        name: 'PRismAI',
        status: 'in_progress',
        head_sha: 'head-sha-1',
        external_id: 'run-1',
        output: { title: 'PRismAI', summary: 'Analyzing changes.' }
      })
    );
  });

  it('creates a check run when one does not already exist', async () => {
    const requestMock = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          check_runs: []
        }
      })
      .mockResolvedValueOnce({
        data: { id: 1001, html_url: 'https://example.test/check/1001' }
      });
    const client: GitHubApiClient = { request: requestMock as GitHubApiClient['request'] };

    const adapter = createGitHubAdapter({ client });

    await expect(
      adapter.updateCheckStatus({
        provider: 'github',
        repository,
        changeRequest: { number: 12 },
        headSha: 'head-sha-2',
        checkName: 'PRismAI',
        status: 'completed',
        conclusion: 'success',
        summary: 'No issues detected.'
      })
    ).resolves.toEqual({
      provider: 'github',
      checkId: '1001',
      url: 'https://example.test/check/1001'
    });

    expect(requestMock).toHaveBeenNthCalledWith(
      2,
      'POST /repos/{owner}/{repo}/check-runs',
      expect.objectContaining({
        owner: 'octo',
        repo: 'hello-world',
        name: 'PRismAI',
        status: 'completed',
        conclusion: 'success',
        head_sha: 'head-sha-2',
        output: { title: 'PRismAI', summary: 'No issues detected.' }
      })
    );
  });

  it('retries after primary rate limit responses using retry-after header', async () => {
    const requestMock = vi
      .fn()
      .mockRejectedValueOnce({
        status: 429,
        message: 'Rate limit exceeded',
        response: { headers: { 'retry-after': '1' } }
      })
      .mockResolvedValueOnce({ data: { id: 1, html_url: 'https://example.test/comment/1' } });
    const sleep = vi.fn().mockResolvedValue(undefined);
    const client: GitHubApiClient = { request: requestMock as GitHubApiClient['request'] };

    const adapter = createGitHubAdapter({
      client,
      sleep,
      maxRetries: 2
    });

    await adapter.postSummaryComment({
      provider: 'github',
      repository,
      changeRequest: { number: 14 },
      body: 'Retry succeeded.'
    });

    expect(sleep).toHaveBeenCalledWith(1_000);
    expect(requestMock).toHaveBeenCalledTimes(2);
  });

  it('fails after exhausting retries for abuse/secondary rate limits', async () => {
    const requestMock = vi.fn().mockRejectedValue({
      status: 403,
      response: {
        headers: {},
        data: { message: 'You have exceeded a secondary rate limit.' }
      }
    });
    const sleep = vi.fn().mockResolvedValue(undefined);
    const client: GitHubApiClient = { request: requestMock as GitHubApiClient['request'] };

    const adapter = createGitHubAdapter({
      client,
      sleep,
      maxRetries: 1,
      initialRetryDelayMs: 25
    });

    await expect(
      adapter.postSummaryComment({
        provider: 'github',
        repository,
        changeRequest: { number: 14 },
        body: 'This should fail.'
      })
    ).rejects.toThrow(
      'GitHub API request failed for "POST /repos/{owner}/{repo}/issues/{issue_number}/comments"'
    );
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledTimes(2);
  });

  it('retries using x-ratelimit-reset when retry-after is absent', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2025-01-01T00:00:00.000Z'));
      const resetEpoch = Math.floor((Date.now() + 4_000) / 1_000);
      const requestMock = vi
        .fn()
        .mockRejectedValueOnce({
          status: 403,
          response: {
            headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetEpoch) },
            data: { message: 'API rate limit exceeded' }
          }
        })
        .mockResolvedValueOnce({ data: { id: 5, html_url: 'https://example.test/comment/5' } });
      const sleep = vi.fn().mockResolvedValue(undefined);
      const client: GitHubApiClient = { request: requestMock as GitHubApiClient['request'] };
      const adapter = createGitHubAdapter({ client, sleep, maxRetries: 2 });

      await adapter.postSummaryComment({
        provider: 'github',
        repository,
        changeRequest: { number: 20 },
        body: 'Retry with reset header.'
      });

      expect(sleep).toHaveBeenCalledTimes(1);
      expect(sleep).toHaveBeenCalledWith(4_000);
      expect(requestMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not retry non-rate-limit errors', async () => {
    const requestMock = vi.fn().mockRejectedValue({
      status: 500,
      response: { headers: {}, data: { message: 'Internal server error' } }
    });
    const sleep = vi.fn().mockResolvedValue(undefined);
    const client: GitHubApiClient = { request: requestMock as GitHubApiClient['request'] };
    const adapter = createGitHubAdapter({ client, sleep, maxRetries: 3, initialRetryDelayMs: 25 });

    await expect(
      adapter.postSummaryComment({
        provider: 'github',
        repository,
        changeRequest: { number: 21 },
        body: 'No retry expected.'
      })
    ).rejects.toThrow(
      'GitHub API request failed for "POST /repos/{owner}/{repo}/issues/{issue_number}/comments"'
    );
    expect(sleep).not.toHaveBeenCalled();
    expect(requestMock).toHaveBeenCalledTimes(1);
  });
});
