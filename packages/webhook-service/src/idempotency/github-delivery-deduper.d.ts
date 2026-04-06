export type DeliveryDeduplicationResult = 'new' | 'duplicate';
export interface GithubDeliveryDeduper {
    markDeliveryProcessed(deliveryId: string): Promise<DeliveryDeduplicationResult>;
    close(): Promise<void>;
}
export declare const GITHUB_DELIVERY_DEDUP_TTL_SECONDS: number;
export declare const buildGithubDeliveryDedupKey: (deliveryId: string) => string;
export declare const createRedisGithubDeliveryDeduper: (redisUrl: string) => Promise<GithubDeliveryDeduper>;
//# sourceMappingURL=github-delivery-deduper.d.ts.map