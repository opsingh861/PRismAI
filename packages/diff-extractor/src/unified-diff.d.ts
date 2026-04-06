import type { DiffContext, DiffFile, WebhookEvent } from '@prismai/shared';
export declare const parseUnifiedDiff: (diff: string) => DiffFile[];
export declare const createDiffContextFromWebhook: (event: WebhookEvent, diff: string, generatedAt?: Date) => DiffContext;
//# sourceMappingURL=unified-diff.d.ts.map