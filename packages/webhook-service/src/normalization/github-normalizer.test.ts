import { describe, expect, it } from 'vitest';

import { normalizeGitHubWebhookEvent } from './github-normalizer.js';

describe('normalizeGitHubWebhookEvent', () => {
  const deliveryId = 'delivery-1';
  const receivedAt = '2026-01-01T00:00:00.000Z';

  it('normalizes pull_request payloads with required fields', () => {
    const normalized = normalizeGitHubWebhookEvent(
      'pull_request',
      {
        action: 'opened',
        repository: {
          id: 7,
          name: 'repo',
          full_name: 'owner/repo',
          default_branch: 'main',
          owner: { login: 'owner' }
        },
        pull_request: {
          id: 22,
          number: 11,
          title: 'My PR',
          body: 'hello',
          state: 'open',
          draft: false,
          user: { login: 'alice' },
          html_url: 'https://github.com/owner/repo/pull/11',
          base: { sha: 'abc', ref: 'main' },
          head: { sha: 'def', ref: 'feature' }
        },
        sender: { login: 'sender' }
      },
      deliveryId,
      receivedAt
    );

    expect(normalized).toMatchObject({
      eventId: deliveryId,
      eventType: 'pull_request',
      action: 'opened',
      receivedAt,
      sender: 'sender',
      repository: {
        id: 7,
        fullName: 'owner/repo'
      },
      pullRequest: {
        number: 11,
        author: 'alice',
        head: { sha: 'def' }
      }
    });
  });

  it('normalizes forced pull_request synchronize payloads', () => {
    const normalized = normalizeGitHubWebhookEvent(
      'pull_request',
      {
        action: 'synchronize',
        forced: true,
        repository: {
          id: 7,
          name: 'repo',
          full_name: 'owner/repo',
          default_branch: 'main',
          owner: { login: 'owner' }
        },
        pull_request: {
          id: 22,
          number: 11,
          title: 'My PR',
          state: 'open',
          draft: false,
          user: { login: 'alice' },
          html_url: 'https://github.com/owner/repo/pull/11',
          base: { sha: 'abc', ref: 'main' },
          head: { sha: 'def', ref: 'feature' }
        }
      },
      deliveryId,
      receivedAt
    );

    expect(normalized).toMatchObject({
      eventType: 'pull_request',
      action: 'synchronize',
      forced: true
    });
  });

  it('throws for unsupported event types', () => {
    expect(() =>
      normalizeGitHubWebhookEvent('issues', { some: 'payload' }, deliveryId, receivedAt)
    ).toThrow("Unsupported GitHub event 'issues'.");
  });

  it('throws when required pull_request fields are missing', () => {
    expect(() =>
      normalizeGitHubWebhookEvent(
        'pull_request',
        {
          action: 'opened',
          repository: {
            id: 7,
            name: 'repo',
            full_name: 'owner/repo',
            default_branch: 'main',
            owner: { login: 'owner' }
          },
          pull_request: {
            id: 22,
            number: 11
          }
        },
        deliveryId,
        receivedAt
      )
    ).toThrow('pull_request payload is missing required fields.');
  });
});
