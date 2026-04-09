export type TimeBucket = 'hour' | 'day';

export type AnalyticsFilters = {
  repoId?: number;
  repoOwner?: string;
  repoName?: string;
};

export type AnalyticsQuery = AnalyticsFilters & {
  start?: string;
  end?: string;
  bucket?: TimeBucket;
};

export type AnalyticsMeta = {
  start: string;
  end: string;
  bucket: TimeBucket;
  filters: AnalyticsFilters;
  generatedAt: string;
};

export type ApiEnvelope<TData, TMeta = AnalyticsMeta> = {
  meta: TMeta;
  data: TData;
};

export type SummaryData = {
  totalEvents: number;
  reviewsCompleted: number;
  issuesFound: number;
  avgLatencyMs: number | null;
  maxLatencyMs: number | null;
  cacheHitRate: number | null;
};

export type VolumePoint = {
  bucket: string;
  volumeEvents: number;
};

export type IssuesPoint = {
  bucket: string;
  issuesFound: number;
};

export type LatencyPoint = {
  bucket: string;
  avgLatencyMs: number | null;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  maxLatencyMs: number | null;
};

export type TopRepoMetric = 'volume' | 'issues' | 'latency';

export type TopRepo = {
  repoId: number;
  repoOwner: string;
  repoName: string;
  volumeEvents: number;
  reviewsCompleted: number;
  issuesFound: number;
  avgLatencyMs: number | null;
  cacheHitRate: number | null;
};

export type TopReposMeta = AnalyticsMeta & {
  limit: number;
  metric: TopRepoMetric;
};
