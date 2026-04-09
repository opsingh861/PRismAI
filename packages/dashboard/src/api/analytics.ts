import { fetchJson } from './client';
import type {
  AnalyticsQuery,
  ApiEnvelope,
  IssuesPoint,
  LatencyPoint,
  SummaryData,
  TopRepo,
  TopReposMeta,
  VolumePoint
} from './types';

const withQuery = (query: AnalyticsQuery): Record<string, string | number | undefined> => ({
  start: query.start,
  end: query.end,
  bucket: query.bucket,
  repoId: query.repoId,
  repoOwner: query.repoOwner,
  repoName: query.repoName
});

export const analyticsApi = {
  getSummary: (query: AnalyticsQuery = {}) =>
    fetchJson<ApiEnvelope<SummaryData>>('/api/analytics/summary', withQuery(query)),
  getVolume: (query: AnalyticsQuery = {}) =>
    fetchJson<ApiEnvelope<VolumePoint[]>>('/api/analytics/volume', withQuery(query)),
  getIssues: (query: AnalyticsQuery = {}) =>
    fetchJson<ApiEnvelope<IssuesPoint[]>>('/api/analytics/issues', withQuery(query)),
  getLatency: (query: AnalyticsQuery = {}) =>
    fetchJson<ApiEnvelope<LatencyPoint[]>>('/api/analytics/latency', withQuery(query)),
  getTopRepos: (query: AnalyticsQuery = {}, limit = 10) =>
    fetchJson<ApiEnvelope<TopRepo[], TopReposMeta>>('/api/analytics/repos/top', {
      ...withQuery(query),
      limit
    })
};
