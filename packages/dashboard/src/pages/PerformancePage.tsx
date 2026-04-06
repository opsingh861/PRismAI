import { useMemo } from 'react';
import { Bar } from 'react-chartjs-2';
import { analyticsApi } from '../api/analytics';
import type { LatencyPoint } from '../api/types';
import { ChartCard } from '../components/ChartCard';
import { Layout } from '../components/Layout';
import { useAnalyticsQuery } from '../hooks/useAnalyticsQuery';
import type { DashboardPageProps } from './types';

type Bin = {
  label: string;
  count: number;
};

const buildHistogram = (points: LatencyPoint[]): Bin[] => {
  const values = points.map((point) => point.p95LatencyMs).filter((value): value is number => value !== null);
  if (values.length === 0) {
    return [];
  }

  const max = Math.max(...values);
  const step = Math.max(10, Math.ceil(max / 5));
  const bins = Array.from({ length: 5 }, (_, index) => ({
    start: index * step,
    end: (index + 1) * step
  }));

  return bins.map((bin, index) => ({
    label: `${bin.start}-${bin.end}ms`,
    count: values.filter((value) =>
      index === bins.length - 1
        ? value >= bin.start && value <= bin.end
        : value >= bin.start && value < bin.end
    ).length
  }));
};

export const PerformancePage = ({ query }: DashboardPageProps) => {
  const { data: latency, loading, error, lastUpdated, isRefreshing } = useAnalyticsQuery<LatencyPoint[]>({
    fetcher: analyticsApi.getLatency,
    query,
    initialData: []
  });
  const histogram = useMemo(() => buildHistogram(latency), [latency]);

  return (
    <Layout
      title="Performance"
      loading={loading}
      error={error}
      lastUpdated={lastUpdated}
      isRefreshing={isRefreshing}
    >
      <ChartCard title="Latency Histogram (P95)">
        <Bar
          data={{
            labels: histogram.map((bin) => bin.label),
            datasets: [
              {
                label: 'Buckets',
                data: histogram.map((bin) => bin.count),
                backgroundColor: '#8b5cf6'
              }
            ]
          }}
          options={{ responsive: true, maintainAspectRatio: false }}
        />
      </ChartCard>
    </Layout>
  );
};
