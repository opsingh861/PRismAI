import { afterEach, describe, expect, it } from 'vitest';

import type { DiffContext, DiffHunk } from '@prismai/shared';

import { chunkDiffContextByTokenBudget } from './chunking.js';

const baseContext = (hunks: DiffHunk[]): DiffContext => ({
  eventId: 'evt-1',
  repositoryFullName: 'octo/repo',
  pullRequestNumber: 42,
  baseSha: 'base-sha',
  headSha: 'head-sha',
  generatedAt: '2024-10-01T00:00:00.000Z',
  files: [
    {
      path: 'src/service.ts',
      changeType: 'modified',
      additions: hunks.reduce((count, hunk) => count + hunk.lines.filter((line) => line.type === 'add').length, 0),
      deletions: hunks.reduce(
        (count, hunk) => count + hunk.lines.filter((line) => line.type === 'delete').length,
        0
      ),
      hunks,
      patch: hunks
        .map((hunk) => [hunk.header, ...hunk.lines.map((line) => line.content)].join('\n'))
        .join('\n')
    }
  ]
});

const buildHunk = (index: number, lineCount: number): DiffHunk => ({
  header: `@@ -${index},${lineCount} +${index},${lineCount} @@`,
  oldStart: index,
  oldLines: lineCount,
  newStart: index,
  newLines: lineCount,
  lines: Array.from({ length: lineCount }, (_, offset) => ({
    type: 'add' as const,
    content: `+const value_${index}_${offset} = "${'token-heavy-value '.repeat(6)}";`,
    newLineNumber: index + offset
  }))
});

const flattenChunkedLines = (context: DiffContext): string[] =>
  context.files.flatMap((file) => file.hunks?.flatMap((hunk) => hunk.lines.map((line) => line.content)) ?? []);

describe('chunkDiffContextByTokenBudget', () => {
  const initialBudget = process.env.MAX_TOKENS_PER_CHUNK;

  afterEach(() => {
    if (initialBudget === undefined) {
      delete process.env.MAX_TOKENS_PER_CHUNK;
    } else {
      process.env.MAX_TOKENS_PER_CHUNK = initialBudget;
    }
  });

  it('splits deterministic chunks while preserving hunk line order within budget', () => {
    const context = baseContext([buildHunk(1, 8), buildHunk(20, 8)]);

    const firstRun = chunkDiffContextByTokenBudget(context, { maxTokensPerChunk: 180 });
    const secondRun = chunkDiffContextByTokenBudget(context, { maxTokensPerChunk: 180 });

    expect(firstRun).toEqual(secondRun);
    expect(firstRun.length).toBeGreaterThan(1);
    expect(firstRun.every((chunk) => chunk.tokenCount <= 180)).toBe(true);

    const originalLines = flattenChunkedLines(context);
    const chunkedLines = firstRun.flatMap((chunk) => flattenChunkedLines(chunk.context));
    expect(chunkedLines).toEqual(originalLines);
  });

  it('uses MAX_TOKENS_PER_CHUNK from environment when no explicit budget is provided', () => {
    process.env.MAX_TOKENS_PER_CHUNK = '150';
    const context = baseContext([buildHunk(1, 6), buildHunk(20, 6)]);

    const chunks = chunkDiffContextByTokenBudget(context);

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.tokenCount <= 150)).toBe(true);
  });

  it('throws when a single hunk line cannot fit within the token budget', () => {
    const context = baseContext([buildHunk(1, 1)]);

    expect(() => chunkDiffContextByTokenBudget(context, { maxTokensPerChunk: 10 })).toThrow(
      'Unable to fit diff segment'
    );
  });

  it('uses explicit maxTokensPerChunk over env value and keeps chunk indexes deterministic', () => {
    process.env.MAX_TOKENS_PER_CHUNK = '80';
    const context = baseContext([buildHunk(1, 5), buildHunk(20, 5)]);

    const envBudgetChunks = chunkDiffContextByTokenBudget(context);
    const explicitBudgetChunks = chunkDiffContextByTokenBudget(context, { maxTokensPerChunk: 180 });
    const repeatedExplicitBudgetChunks = chunkDiffContextByTokenBudget(context, { maxTokensPerChunk: 180 });

    expect(envBudgetChunks.length).toBeGreaterThan(explicitBudgetChunks.length);
    expect(explicitBudgetChunks).toEqual(repeatedExplicitBudgetChunks);
    expect(explicitBudgetChunks.map((chunk) => chunk.chunkIndex)).toEqual(
      explicitBudgetChunks.map((_, index) => index)
    );
  });

  it('throws when a non-hunk file segment cannot fit the token budget', () => {
    const context: DiffContext = {
      eventId: 'evt-1',
      repositoryFullName: 'octo/repo',
      pullRequestNumber: 42,
      baseSha: 'base-sha',
      headSha: 'head-sha',
      generatedAt: '2024-10-01T00:00:00.000Z',
      files: [
        {
          path: 'assets/logo.png',
          changeType: 'modified',
          additions: 0,
          deletions: 0,
          patch: `Binary files differ ${'x'.repeat(400)}`
        }
      ]
    };

    expect(() => chunkDiffContextByTokenBudget(context, { maxTokensPerChunk: 50 })).toThrow(
      'Unable to fit diff segment for "assets/logo.png" within token budget.'
    );
  });

  it('returns no chunks for an empty file list', () => {
    const context: DiffContext = {
      eventId: 'evt-1',
      repositoryFullName: 'octo/repo',
      pullRequestNumber: 42,
      baseSha: 'base-sha',
      headSha: 'head-sha',
      generatedAt: '2024-10-01T00:00:00.000Z',
      files: []
    };

    expect(chunkDiffContextByTokenBudget(context, { maxTokensPerChunk: 100 })).toEqual([]);
  });
});

