import { analyticsApi } from '../api/analytics';
import type { SummaryData } from '../api/types';
import { Layout } from '../components/Layout';
import { StatCard } from '../components/StatCard';
import { useAnalyticsQuery } from '../hooks/useAnalyticsQuery';
import type { DashboardPageProps } from './types';

const emptySummary: SummaryData = {
  totalEvents: 0,
  reviewsCompleted: 0,
  issuesFound: 0,
  avgLatencyMs: null,
  maxLatencyMs: null,
  cacheHitRate: null
};

const formatNumber = (value: number): string => value.toLocaleString();
const formatMs = (value: number | null): string => (value === null ? 'N/A' : `${Math.round(value)} ms`);
const formatPercent = (value: number | null): string =>
  value === null ? 'N/A' : `${(value * 100).toFixed(1)}%`;

export const OverviewPage = ({ query }: DashboardPageProps) => {
  const { data: summary, loading, error, lastUpdated, isRefreshing } = useAnalyticsQuery<SummaryData>({
    fetcher: analyticsApi.getSummary,
    query,
    initialData: emptySummary
  });

  return (
    <Layout
      title="Overview"
      loading={loading}
      error={error}
      lastUpdated={lastUpdated}
      isRefreshing={isRefreshing}
    >
      <div className="stats-grid">
        <StatCard label="Total Events" value={formatNumber(summary.totalEvents)} />
        <StatCard label="Reviews Completed" value={formatNumber(summary.reviewsCompleted)} />
        <StatCard label="Issues Found" value={formatNumber(summary.issuesFound)} />
        <StatCard label="Average Latency" value={formatMs(summary.avgLatencyMs)} />
        <StatCard label="Max Latency" value={formatMs(summary.maxLatencyMs)} />
        <StatCard label="Cache Hit Rate" value={formatPercent(summary.cacheHitRate)} />
      </div>
    </Layout>
  );
};
