import { useCallback } from 'react';
import { analyticsApi } from '../api/analytics';
import type { AnalyticsQuery, TopRepo } from '../api/types';
import { Layout } from '../components/Layout';
import { useAnalyticsQuery } from '../hooks/useAnalyticsQuery';
import type { DashboardPageProps } from './types';

const formatLatency = (value: number | null): string => (value === null ? 'N/A' : `${Math.round(value)} ms`);
const formatRate = (value: number | null): string =>
  value === null ? 'N/A' : `${(value * 100).toFixed(1)}%`;

export const ReposPage = ({ query }: DashboardPageProps) => {
  const fetchTopRepos = useCallback(
    (requestQuery: AnalyticsQuery) => analyticsApi.getTopRepos(requestQuery, 10),
    []
  );
  const { data: repos, loading, error, lastUpdated, isRefreshing } = useAnalyticsQuery<TopRepo[]>({
    fetcher: fetchTopRepos,
    query,
    initialData: []
  });

  return (
    <Layout
      title="Repos"
      loading={loading}
      error={error}
      lastUpdated={lastUpdated}
      isRefreshing={isRefreshing}
    >
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Rank</th>
              <th>Repository</th>
              <th>Volume</th>
              <th>Issues</th>
              <th>Avg Latency</th>
              <th>Cache Hit Rate</th>
            </tr>
          </thead>
          <tbody>
            {repos.map((repo, index) => (
              <tr key={repo.repoId}>
                <td>{index + 1}</td>
                <td>{`${repo.repoOwner}/${repo.repoName}`}</td>
                <td>{repo.volumeEvents.toLocaleString()}</td>
                <td>{repo.issuesFound.toLocaleString()}</td>
                <td>{formatLatency(repo.avgLatencyMs)}</td>
                <td>{formatRate(repo.cacheHitRate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Layout>
  );
};
