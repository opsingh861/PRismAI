import { useMemo } from 'react';
import { Line } from 'react-chartjs-2';
import { analyticsApi } from '../api/analytics';
import type { LatencyPoint, VolumePoint } from '../api/types';
import { ChartCard } from '../components/ChartCard';
import { Layout } from '../components/Layout';
import { useAnalyticsQuery } from '../hooks/useAnalyticsQuery';
import type { DashboardPageProps } from './types';

const toLabel = (value: string): string => new Date(value).toLocaleDateString();

const resolveLatestUpdate = (...values: Array<Date | null>): Date | null =>
  values.reduce<Date | null>((latest, value) => {
    if (!value) {
      return latest;
    }
    if (!latest || value > latest) {
      return value;
    }
    return latest;
  }, null);

export const TrendsPage = ({ query }: DashboardPageProps) => {
  const volumeState = useAnalyticsQuery<VolumePoint[]>({
    fetcher: analyticsApi.getVolume,
    query,
    initialData: []
  });
  const latencyState = useAnalyticsQuery<LatencyPoint[]>({
    fetcher: analyticsApi.getLatency,
    query,
    initialData: []
  });
  const loading = volumeState.loading || latencyState.loading;
  const error = volumeState.error ?? latencyState.error;
  const isRefreshing = volumeState.isRefreshing || latencyState.isRefreshing;
  const lastUpdated = useMemo(
    () => resolveLatestUpdate(volumeState.lastUpdated, latencyState.lastUpdated),
    [latencyState.lastUpdated, volumeState.lastUpdated]
  );

  return (
    <Layout
      title="Trends"
      loading={loading}
      error={error}
      lastUpdated={lastUpdated}
      isRefreshing={isRefreshing}
    >
      <div className="charts-grid">
        <ChartCard title="Event Volume">
          <Line
            data={{
              labels: volumeState.data.map((point) => toLabel(point.bucket)),
              datasets: [
                {
                  label: 'Events',
                  data: volumeState.data.map((point) => point.volumeEvents),
                  borderColor: '#2563eb',
                  backgroundColor: 'rgba(37,99,235,0.2)',
                  fill: true
                }
              ]
            }}
            options={{ responsive: true, maintainAspectRatio: false }}
          />
        </ChartCard>
        <ChartCard title="Latency (p50 / p95)">
          <Line
            data={{
              labels: latencyState.data.map((point) => toLabel(point.bucket)),
              datasets: [
                {
                  label: 'P50 Latency',
                  data: latencyState.data.map((point) => point.p50LatencyMs ?? 0),
                  borderColor: '#16a34a'
                },
                {
                  label: 'P95 Latency',
                  data: latencyState.data.map((point) => point.p95LatencyMs ?? 0),
                  borderColor: '#ef4444'
                }
              ]
            }}
            options={{ responsive: true, maintainAspectRatio: false }}
          />
        </ChartCard>
      </div>
    </Layout>
  );
};
