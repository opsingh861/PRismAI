import type { WebhookEvent } from '@prismai/shared';
import { type FastifyPluginAsync } from 'fastify';
import { type GithubDeliveryDeduper } from '../idempotency/github-delivery-deduper.js';
interface WebhookPublishResult {
    topic: string;
    analyticsEventType: 'pr_created' | 'pr_updated';
}
interface WebhookPublisher {
    publish(event: WebhookEvent): Promise<WebhookPublishResult | null>;
}
interface GithubWebhookRouteOptions {
    webhookSecret: string;
    deliveryDeduper: GithubDeliveryDeduper;
    webhookPublisher: WebhookPublisher;
}
export declare const validateGithubWebhookSignature: (signature: string, body: Buffer, secret: string) => boolean;
export declare const githubWebhookRoute: FastifyPluginAsync<GithubWebhookRouteOptions>;
export {};
//# sourceMappingURL=github.d.ts.map