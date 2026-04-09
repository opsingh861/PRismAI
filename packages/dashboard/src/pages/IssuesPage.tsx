import { Bar } from 'react-chartjs-2';
import { analyticsApi } from '../api/analytics';
import type { IssuesPoint } from '../api/types';
import { ChartCard } from '../components/ChartCard';
import { Layout } from '../components/Layout';
import { useAnalyticsQuery } from '../hooks/useAnalyticsQuery';
import type { DashboardPageProps } from './types';

const toLabel = (value: string): string => new Date(value).toLocaleDateString();

export const IssuesPage = ({ query }: DashboardPageProps) => {
  const { data: issues, loading, error, lastUpdated, isRefreshing } = useAnalyticsQuery<IssuesPoint[]>({
    fetcher: analyticsApi.getIssues,
    query,
    initialData: []
  });

  return (
    <Layout
      title="Issues"
      loading={loading}
      error={error}
      lastUpdated={lastUpdated}
      isRefreshing={isRefreshing}
    >
      <ChartCard title="Issues Found by Time Bucket">
        <Bar
          data={{
            labels: issues.map((point) => toLabel(point.bucket)),
            datasets: [
              {
                label: 'Issues Found',
                data: issues.map((point) => point.issuesFound),
                backgroundColor: '#f59e0b'
              }
            ]
          }}
          options={{ responsive: true, maintainAspectRatio: false }}
        />
      </ChartCard>
    </Layout>
  );
};
