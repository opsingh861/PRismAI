import { getEncoding } from 'js-tiktoken';
const DEFAULT_MAX_TOKENS_PER_CHUNK = 4000;
const HUNK_SUFFIX_PATTERN = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@(.*)$/;
let defaultEncoder;
const getDefaultEncoder = () => {
    defaultEncoder ??= getEncoding('cl100k_base');
    return defaultEncoder;
};
const resolveMaxTokensPerChunk = (value) => {
    if (value !== undefined) {
        if (!Number.isInteger(value) || value <= 0) {
            throw new Error('maxTokensPerChunk must be a positive integer.');
        }
        return value;
    }
    const raw = process.env.MAX_TOKENS_PER_CHUNK;
    if (raw === undefined || raw.trim().length === 0) {
        return DEFAULT_MAX_TOKENS_PER_CHUNK;
    }
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error('MAX_TOKENS_PER_CHUNK must be a positive integer.');
    }
    return parsed;
};
const hunkLineStep = (line) => {
    if (line.type === 'add') {
        return { oldStep: 0, newStep: 1 };
    }
    if (line.type === 'delete') {
        return { oldStep: 1, newStep: 0 };
    }
    if (line.type === 'context') {
        return { oldStep: 1, newStep: 1 };
    }
    return { oldStep: 0, newStep: 0 };
};
const summarizeHunkLines = (lines) => lines.reduce((summary, line) => {
    const step = hunkLineStep(line);
    return {
        oldLines: summary.oldLines + step.oldStep,
        newLines: summary.newLines + step.newStep
    };
}, { oldLines: 0, newLines: 0 });
const buildHunkHeader = (source, oldStart, newStart, lines) => {
    const suffix = HUNK_SUFFIX_PATTERN.exec(source.header)?.[1] ?? '';
    const { oldLines, newLines } = summarizeHunkLines(lines);
    return `@@ -${oldStart},${oldLines} +${newStart},${newLines} @@${suffix}`;
};
const splitHunk = (hunk, start, end) => {
    const allLinesBeforeSlice = hunk.lines.slice(0, start);
    const { oldLines: oldBefore, newLines: newBefore } = summarizeHunkLines(allLinesBeforeSlice);
    const lines = hunk.lines.slice(start, end);
    const { oldLines, newLines } = summarizeHunkLines(lines);
    const oldStart = hunk.oldStart + oldBefore;
    const newStart = hunk.newStart + newBefore;
    return {
        header: buildHunkHeader(hunk, oldStart, newStart, lines),
        oldStart,
        oldLines,
        newStart,
        newLines,
        lines
    };
};
const buildPatchFromHunks = (hunks) => hunks
    .map((hunk) => [hunk.header, ...hunk.lines.map((line) => line.content)].join('\n'))
    .join('\n');
const buildFileFromHunks = (identity, hunks) => {
    const additions = hunks.reduce((count, hunk) => count + hunk.lines.filter((line) => line.type === 'add').length, 0);
    const deletions = hunks.reduce((count, hunk) => count + hunk.lines.filter((line) => line.type === 'delete').length, 0);
    const patch = buildPatchFromHunks(hunks);
    return {
        path: identity.path,
        ...(identity.previousPath ? { previousPath: identity.previousPath } : {}),
        changeType: identity.changeType,
        additions,
        deletions,
        ...(patch.length > 0 ? { patch } : {}),
        hunks
    };
};
const buildFileIdentity = (file) => ({
    path: file.path,
    ...(file.previousPath ? { previousPath: file.previousPath } : {}),
    changeType: file.changeType
});
const buildDiffContext = (source, files) => ({
    eventId: source.eventId,
    repositoryFullName: source.repositoryFullName,
    pullRequestNumber: source.pullRequestNumber,
    baseSha: source.baseSha,
    headSha: source.headSha,
    files,
    generatedAt: source.generatedAt
});
const serializeDiffContext = (context) => JSON.stringify({
    eventId: context.eventId,
    repositoryFullName: context.repositoryFullName,
    pullRequestNumber: context.pullRequestNumber,
    baseSha: context.baseSha,
    headSha: context.headSha,
    generatedAt: context.generatedAt,
    files: context.files.map((file) => ({
        path: file.path,
        ...(file.previousPath ? { previousPath: file.previousPath } : {}),
        changeType: file.changeType,
        additions: file.additions,
        deletions: file.deletions,
        ...(file.patch ? { patch: file.patch } : {}),
        ...(file.hunks
            ? {
                hunks: file.hunks.map((hunk) => ({
                    header: hunk.header,
                    oldStart: hunk.oldStart,
                    oldLines: hunk.oldLines,
                    newStart: hunk.newStart,
                    newLines: hunk.newLines,
                    lines: hunk.lines.map((line) => ({
                        type: line.type,
                        content: line.content,
                        ...(line.oldLineNumber !== undefined ? { oldLineNumber: line.oldLineNumber } : {}),
                        ...(line.newLineNumber !== undefined ? { newLineNumber: line.newLineNumber } : {})
                    }))
                }))
            }
            : {})
    }))
});
const countContextTokens = (context, encoder) => encoder.encode(serializeDiffContext(context)).length;
const buildSegments = (context) => context.files.flatMap((file) => {
    const identity = buildFileIdentity(file);
    if (!file.hunks || file.hunks.length === 0) {
        return [{ identity, file, isHunkSegment: false }];
    }
    return file.hunks.map((hunk) => ({
        identity,
        file: buildFileFromHunks(identity, [hunk]),
        isHunkSegment: true
    }));
});
const sameIdentity = (a, b) => a.path === b.path && a.previousPath === b.previousPath && a.changeType === b.changeType;
const appendSegmentFiles = (files, segment) => {
    const existingIndex = files.findIndex((file) => sameIdentity(buildFileIdentity(file), segment.identity));
    if (existingIndex < 0) {
        return [...files, segment.file];
    }
    const existingFile = files[existingIndex];
    if (!existingFile || !existingFile.hunks || !segment.file.hunks || segment.file.hunks.length === 0) {
        return files;
    }
    const mergedHunks = [...existingFile.hunks, ...segment.file.hunks];
    const mergedFile = buildFileFromHunks(segment.identity, mergedHunks);
    return files.map((file, index) => (index === existingIndex ? mergedFile : file));
};
const splitSegmentToFit = (source, segment, maxTokensPerChunk, encoder) => {
    const hunk = segment.file.hunks?.[0];
    if (!segment.isHunkSegment || !hunk || hunk.lines.length < 2) {
        throw new Error(`Unable to fit diff segment for "${segment.identity.path}" within token budget.`);
    }
    const splitSegments = [];
    let cursor = 0;
    while (cursor < hunk.lines.length) {
        let nextCursor = cursor + 1;
        let bestCursor = -1;
        while (nextCursor <= hunk.lines.length) {
            const partialHunk = splitHunk(hunk, cursor, nextCursor);
            const candidateFile = buildFileFromHunks(segment.identity, [partialHunk]);
            const candidateContext = buildDiffContext(source, [candidateFile]);
            const tokenCount = countContextTokens(candidateContext, encoder);
            if (tokenCount > maxTokensPerChunk) {
                break;
            }
            bestCursor = nextCursor;
            nextCursor += 1;
        }
        if (bestCursor < 0) {
            throw new Error(`Unable to fit a single hunk line for "${segment.identity.path}" within token budget.`);
        }
        const splitHunkPart = splitHunk(hunk, cursor, bestCursor);
        splitSegments.push({
            identity: segment.identity,
            file: buildFileFromHunks(segment.identity, [splitHunkPart]),
            isHunkSegment: true
        });
        cursor = bestCursor;
    }
    return splitSegments;
};
export const chunkDiffContextByTokenBudget = (context, options = {}) => {
    const maxTokensPerChunk = resolveMaxTokensPerChunk(options.maxTokensPerChunk);
    const encoder = options.encoder ?? getDefaultEncoder();
    const pendingSegments = buildSegments(context);
    const chunks = [];
    let currentFiles = [];
    const flushChunk = () => {
        if (currentFiles.length === 0) {
            return;
        }
        const chunkContext = buildDiffContext(context, currentFiles);
        const tokenCount = countContextTokens(chunkContext, encoder);
        chunks.push({
            chunkIndex: chunks.length,
            tokenCount,
            context: chunkContext
        });
        currentFiles = [];
    };
    while (pendingSegments.length > 0) {
        const segment = pendingSegments.shift();
        if (!segment) {
            continue;
        }
        const candidateFiles = appendSegmentFiles(currentFiles, segment);
        const candidateContext = buildDiffContext(context, candidateFiles);
        const candidateTokenCount = countContextTokens(candidateContext, encoder);
        if (candidateTokenCount <= maxTokensPerChunk) {
            currentFiles = candidateFiles;
            continue;
        }
        if (currentFiles.length > 0) {
            flushChunk();
            pendingSegments.unshift(segment);
            continue;
        }
        const splitSegments = splitSegmentToFit(context, segment, maxTokensPerChunk, encoder);
        pendingSegments.unshift(...splitSegments);
    }
    flushChunk();
    return chunks;
};
