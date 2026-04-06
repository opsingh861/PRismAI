const DIFF_HEADER_PREFIX = 'diff --git ';
const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const trimQuotes = (value) => value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
const normalizeDiffPath = (rawPath) => {
    const withoutTabSuffix = rawPath.split('\t')[0] ?? rawPath;
    const unquoted = trimQuotes(withoutTabSuffix.trim());
    if (unquoted === '/dev/null') {
        return unquoted;
    }
    if (unquoted.startsWith('a/') || unquoted.startsWith('b/')) {
        return unquoted.slice(2);
    }
    return unquoted;
};
const parseDiffGitHeader = (line) => {
    const quoted = /^diff --git "a\/(.+)" "b\/(.+)"$/.exec(line);
    if (quoted) {
        return { fromPath: quoted[1], toPath: quoted[2] };
    }
    const plain = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    if (!plain) {
        return null;
    }
    return { fromPath: plain[1], toPath: plain[2] };
};
const createDraft = (path, previousPath) => ({
    path,
    ...(previousPath ? { previousPath } : {}),
    changeType: previousPath && previousPath !== path ? 'renamed' : 'modified',
    additions: 0,
    deletions: 0,
    hunks: []
});
const inferChangeTypeFromPaths = (draft) => {
    if (draft.path === '/dev/null') {
        return 'deleted';
    }
    if (draft.previousPath === '/dev/null') {
        return 'added';
    }
    if (draft.previousPath && draft.previousPath !== draft.path) {
        return 'renamed';
    }
    return draft.changeType;
};
const toDiffFile = (draft) => {
    const patch = draft.hunks
        .map((hunk) => [hunk.header, ...hunk.lines.map((line) => line.content)].join('\n'))
        .join('\n');
    const changeType = inferChangeTypeFromPaths(draft);
    const file = {
        path: changeType === 'deleted' && draft.previousPath ? draft.previousPath : draft.path,
        changeType,
        additions: draft.additions,
        deletions: draft.deletions,
        ...(draft.previousPath && draft.previousPath !== '/dev/null' ? { previousPath: draft.previousPath } : {}),
        ...(patch.length > 0 ? { patch } : {}),
        ...(draft.hunks.length > 0 ? { hunks: draft.hunks } : {})
    };
    return file;
};
const createHunkLine = (line, oldLineNumber, newLineNumber) => {
    if (line.startsWith('+')) {
        return {
            hunkLine: { type: 'add', content: line, newLineNumber },
            nextOldLine: oldLineNumber,
            nextNewLine: newLineNumber + 1
        };
    }
    if (line.startsWith('-')) {
        return {
            hunkLine: { type: 'delete', content: line, oldLineNumber },
            nextOldLine: oldLineNumber + 1,
            nextNewLine: newLineNumber
        };
    }
    if (line.startsWith(' ')) {
        return {
            hunkLine: { type: 'context', content: line, oldLineNumber, newLineNumber },
            nextOldLine: oldLineNumber + 1,
            nextNewLine: newLineNumber + 1
        };
    }
    return {
        hunkLine: { type: 'meta', content: line },
        nextOldLine: oldLineNumber,
        nextNewLine: newLineNumber
    };
};
export const parseUnifiedDiff = (diff) => {
    const lines = diff.split(/\r?\n/);
    const files = [];
    let currentFile = null;
    let currentHunk = null;
    let oldCursor = 0;
    let newCursor = 0;
    const flushCurrent = () => {
        if (!currentFile) {
            return;
        }
        files.push(toDiffFile(currentFile));
        currentFile = null;
        currentHunk = null;
        oldCursor = 0;
        newCursor = 0;
    };
    for (const line of lines) {
        if (line.startsWith(DIFF_HEADER_PREFIX)) {
            flushCurrent();
            const parsed = parseDiffGitHeader(line);
            if (!parsed) {
                continue;
            }
            const fromPath = normalizeDiffPath(parsed.fromPath);
            const toPath = normalizeDiffPath(parsed.toPath);
            currentFile = createDraft(toPath, fromPath);
            continue;
        }
        if (!currentFile) {
            continue;
        }
        if (line.startsWith('new file mode ')) {
            currentFile.changeType = 'added';
            continue;
        }
        if (line.startsWith('deleted file mode ')) {
            currentFile.changeType = 'deleted';
            continue;
        }
        if (line.startsWith('rename from ')) {
            currentFile.previousPath = normalizeDiffPath(line.slice('rename from '.length));
            currentFile.changeType = 'renamed';
            continue;
        }
        if (line.startsWith('rename to ')) {
            currentFile.path = normalizeDiffPath(line.slice('rename to '.length));
            currentFile.changeType = 'renamed';
            continue;
        }
        if (line.startsWith('--- ')) {
            const oldPath = normalizeDiffPath(line.slice(4));
            currentFile.previousPath = oldPath;
            if (oldPath === '/dev/null') {
                currentFile.changeType = 'added';
            }
            continue;
        }
        if (line.startsWith('+++ ')) {
            const newPath = normalizeDiffPath(line.slice(4));
            currentFile.path = newPath;
            if (newPath === '/dev/null') {
                currentFile.changeType = 'deleted';
            }
            continue;
        }
        const hunkHeader = HUNK_HEADER.exec(line);
        if (hunkHeader) {
            const oldStart = Number.parseInt(hunkHeader[1], 10);
            const oldLines = Number.parseInt(hunkHeader[2] ?? '1', 10);
            const newStart = Number.parseInt(hunkHeader[3], 10);
            const newLines = Number.parseInt(hunkHeader[4] ?? '1', 10);
            currentHunk = {
                header: line,
                oldStart,
                oldLines,
                newStart,
                newLines,
                lines: []
            };
            currentFile.hunks.push(currentHunk);
            oldCursor = oldStart;
            newCursor = newStart;
            continue;
        }
        if (!currentHunk) {
            continue;
        }
        const { hunkLine, nextOldLine, nextNewLine } = createHunkLine(line, oldCursor, newCursor);
        oldCursor = nextOldLine;
        newCursor = nextNewLine;
        currentHunk.lines.push(hunkLine);
        if (hunkLine.type === 'add') {
            currentFile.additions += 1;
        }
        else if (hunkLine.type === 'delete') {
            currentFile.deletions += 1;
        }
    }
    flushCurrent();
    return files;
};
export const createDiffContextFromWebhook = (event, diff, generatedAt = new Date()) => {
    if (event.eventType !== 'pull_request') {
        throw new Error(`Unsupported webhook event type "${event.eventType}" for diff extraction.`);
    }
    return {
        eventId: event.eventId,
        repositoryFullName: event.repository.fullName,
        pullRequestNumber: event.pullRequest.number,
        baseSha: event.pullRequest.base.sha,
        headSha: event.pullRequest.head.sha,
        files: parseUnifiedDiff(diff),
        generatedAt: generatedAt.toISOString()
    };
};
