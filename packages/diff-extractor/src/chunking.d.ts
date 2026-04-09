import type { DiffContext } from '@prismai/shared';
import { type Tiktoken } from 'js-tiktoken';
export interface ChunkDiffContextOptions {
    maxTokensPerChunk?: number;
    encoder?: Tiktoken;
}
export interface DiffContextChunk {
    chunkIndex: number;
    tokenCount: number;
    context: DiffContext;
}
export declare const chunkDiffContextByTokenBudget: (context: DiffContext, options?: ChunkDiffContextOptions) => DiffContextChunk[];
//# sourceMappingURL=chunking.d.ts.map