export type DiffChangeType = 'added' | 'modified' | 'deleted' | 'renamed';

export interface DiffHunkLine {
  type: 'context' | 'add' | 'delete' | 'meta';
  content: string;
  oldLineNumber?: number;
  newLineNumber?: number;
}

export interface DiffHunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffHunkLine[];
}

export interface DiffFile {
  path: string;
  previousPath?: string;
  changeType: DiffChangeType;
  additions: number;
  deletions: number;
  patch?: string;
  hunks?: DiffHunk[];
}

export interface DiffContext {
  eventId: string;
  repositoryFullName: string;
  pullRequestNumber: number;
  baseSha: string;
  headSha: string;
  files: DiffFile[];
  generatedAt: string;
}
