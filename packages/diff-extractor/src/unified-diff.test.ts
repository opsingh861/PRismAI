import { describe, expect, it } from 'vitest';

import type { WebhookEvent } from '@prismai/shared';

import { createDiffContextFromWebhook, parseUnifiedDiff } from './unified-diff.js';

const pullRequestEvent: WebhookEvent = {
  eventId: 'evt-1',
  provider: 'github',
  eventType: 'pull_request',
  action: 'opened',
  deliveryId: 'delivery-1',
  receivedAt: '2024-10-01T00:00:00.000Z',
  repository: {
    id: 99,
    owner: 'octo',
    name: 'repo',
    fullName: 'octo/repo',
    defaultBranch: 'main'
  },
  pullRequest: {
    id: 101,
    number: 42,
    title: 'Improve parser',
    draft: false,
    state: 'open',
    author: 'octocat',
    url: 'https://example.test/pr/42',
    base: { sha: 'base-sha', ref: 'main' },
    head: { sha: 'head-sha', ref: 'feature/parser' }
  }
};

describe('parseUnifiedDiff', () => {
  it('parses modified, renamed, and deleted files with hunk metadata', () => {
    const diff = [
      'diff --git a/src/service.ts b/src/service.ts',
      'index 1111111..2222222 100644',
      '--- a/src/service.ts',
      '+++ b/src/service.ts',
      '@@ -1,2 +1,3 @@',
      ' const a = 1;',
      '-const b = 2;',
      '+const b = 3;',
      '+const c = 4;',
      'diff --git a/src/legacy.ts b/src/renamed.ts',
      'similarity index 98%',
      'rename from src/legacy.ts',
      'rename to src/renamed.ts',
      '@@ -10,1 +10,1 @@',
      '-export const legacy = true;',
      '+export const renamed = true;',
      'diff --git a/src/deleted.ts b/src/deleted.ts',
      'deleted file mode 100644',
      '--- a/src/deleted.ts',
      '+++ /dev/null',
      '@@ -1,1 +0,0 @@',
      '-export const removed = true;'
    ].join('\n');

    const files = parseUnifiedDiff(diff);

    expect(files).toHaveLength(3);
    expect(files[0]).toMatchObject({
      path: 'src/service.ts',
      changeType: 'modified',
      additions: 2,
      deletions: 1
    });
    expect(files[0]?.hunks?.[0]).toMatchObject({
      oldStart: 1,
      oldLines: 2,
      newStart: 1,
      newLines: 3
    });
    expect(files[1]).toMatchObject({
      path: 'src/renamed.ts',
      previousPath: 'src/legacy.ts',
      changeType: 'renamed',
      additions: 1,
      deletions: 1
    });
    expect(files[2]).toMatchObject({
      path: 'src/deleted.ts',
      changeType: 'deleted',
      additions: 0,
      deletions: 1
    });
  });

  it('handles binary diffs, pure renames, and empty diff payloads', () => {
    const binaryAndRenameDiff = [
      'diff --git "a/assets/logo old.png" "b/assets/logo old.png"',
      'index 9fceb02..7c3f4ab 100644',
      'Binary files "a/assets/logo old.png" and "b/assets/logo old.png" differ',
      'diff --git a/docs/old-name.md b/docs/new-name.md',
      'similarity index 100%',
      'rename from docs/old-name.md',
      'rename to docs/new-name.md'
    ].join('\n');

    const files = parseUnifiedDiff(binaryAndRenameDiff);

    expect(files).toHaveLength(2);
    expect(files[0]).toEqual({
      path: 'assets/logo old.png',
      previousPath: 'assets/logo old.png',
      changeType: 'modified',
      additions: 0,
      deletions: 0
    });
    expect(files[1]).toEqual({
      path: 'docs/new-name.md',
      previousPath: 'docs/old-name.md',
      changeType: 'renamed',
      additions: 0,
      deletions: 0
    });
    expect(parseUnifiedDiff('')).toEqual([]);
  });

  it('parses large patches without dropping hunks or line counts', () => {
    const largeHunkLines = [
      ...Array.from({ length: 200 }, (_, index) => `-const oldValue${index + 1} = ${index + 1};`),
      ...Array.from({ length: 220 }, (_, index) => `+const newValue${index + 1} = ${index + 1};`)
    ];
    const diff = [
      'diff --git a/src/huge.ts b/src/huge.ts',
      '--- a/src/huge.ts',
      '+++ b/src/huge.ts',
      '@@ -1,200 +1,220 @@',
      ...largeHunkLines,
      '@@ -300,2 +320,3 @@',
      ' const keep = true;',
      '-const remove = true;',
      '+const add = true;',
      '+const plus = true;'
    ].join('\n');

    const [file] = parseUnifiedDiff(diff);

    expect(file).toMatchObject({
      path: 'src/huge.ts',
      changeType: 'modified',
      additions: 222,
      deletions: 201
    });
    expect(file?.hunks).toHaveLength(2);
    expect(file?.hunks?.[0]?.lines).toHaveLength(420);
    expect(file?.hunks?.[1]?.lines).toHaveLength(4);
  });
});

describe('createDiffContextFromWebhook', () => {
  it('builds diff context aligned with webhook and parsed files', () => {
    const context = createDiffContextFromWebhook(
      pullRequestEvent,
      ['diff --git a/src/new.ts b/src/new.ts', 'new file mode 100644', '--- /dev/null', '+++ b/src/new.ts', '@@ -0,0 +1,1 @@', '+export const x = 1;'].join('\n'),
      new Date('2024-10-02T12:00:00.000Z')
    );

    expect(context).toMatchObject({
      eventId: 'evt-1',
      repositoryFullName: 'octo/repo',
      pullRequestNumber: 42,
      baseSha: 'base-sha',
      headSha: 'head-sha',
      generatedAt: '2024-10-02T12:00:00.000Z'
    });
    expect(context.files[0]).toMatchObject({
      path: 'src/new.ts',
      changeType: 'added',
      additions: 1,
      deletions: 0
    });
  });
});
