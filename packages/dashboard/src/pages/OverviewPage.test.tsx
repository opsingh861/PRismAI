// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { analyticsApi } from '../api/analytics';
import { useAnalyticsQuery } from '../hooks/useAnalyticsQuery';
import { OverviewPage } from './OverviewPage';

vi.mock('../api/analytics', () => ({
  analyticsApi: {
    getSummary: vi.fn()
  }
}));

vi.mock('../hooks/useAnalyticsQuery', () => ({
  useAnalyticsQuery: vi.fn()
}));

const mockedUseAnalyticsQuery = vi.mocked(useAnalyticsQuery);

describe('OverviewPage', () => {
  beforeEach(() => {
    mockedUseAnalyticsQuery.mockReset();
  });

  it('renders summary metrics from hook data and wires analytics fetcher', () => {
    mockedUseAnalyticsQuery.mockReturnValue({
      data: {
        totalEvents: 12345,
        reviewsCompleted: 67,
        issuesFound: 89,
        avgLatencyMs: 101.2,
        maxLatencyMs: 403.9,
        cacheHitRate: 0.678
      },
      loading: false,
      error: null,
      lastUpdated: new Date('2025-01-01T00:00:00.000Z'),
      isRefreshing: false,
      refetch: vi.fn()
    });

    render(<OverviewPage query={{ bucket: 'day' }} />);

    expect(mockedUseAnalyticsQuery).toHaveBeenCalledWith({
      fetcher: analyticsApi.getSummary,
      query: { bucket: 'day' },
      initialData: {
        totalEvents: 0,
        reviewsCompleted: 0,
        issuesFound: 0,
        avgLatencyMs: null,
        maxLatencyMs: null,
        cacheHitRate: null
      }
    });
    expect(screen.getByText('12,345')).toBeInTheDocument();
    expect(screen.getByText('67')).toBeInTheDocument();
    expect(screen.getByText('89')).toBeInTheDocument();
    expect(screen.getByText('101 ms')).toBeInTheDocument();
    expect(screen.getByText('404 ms')).toBeInTheDocument();
    expect(screen.getByText('67.8%')).toBeInTheDocument();
  });

  it('shows loading state from shared layout', () => {
    mockedUseAnalyticsQuery.mockReturnValue({
      data: {
        totalEvents: 0,
        reviewsCompleted: 0,
        issuesFound: 0,
        avgLatencyMs: null,
        maxLatencyMs: null,
        cacheHitRate: null
      },
      loading: true,
      error: null,
      lastUpdated: null,
      isRefreshing: false,
      refetch: vi.fn()
    });

    render(<OverviewPage query={{}} />);
    expect(screen.getByText('Loading data...')).toBeInTheDocument();
  });

  it('shows error state from shared layout', () => {
    mockedUseAnalyticsQuery.mockReturnValue({
      data: {
        totalEvents: 0,
        reviewsCompleted: 0,
        issuesFound: 0,
        avgLatencyMs: null,
        maxLatencyMs: null,
        cacheHitRate: null
      },
      loading: false,
      error: 'Service unavailable',
      lastUpdated: null,
      isRefreshing: false,
      refetch: vi.fn()
    });

    render(<OverviewPage query={{}} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Service unavailable');
  });
});
