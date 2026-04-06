import { useMemo, useState } from 'react';
import type { AnalyticsQuery } from './api/types';
import { IssuesPage } from './pages/IssuesPage';
import { OverviewPage } from './pages/OverviewPage';
import { PerformancePage } from './pages/PerformancePage';
import { ReposPage } from './pages/ReposPage';
import { TrendsPage } from './pages/TrendsPage';

type PageKey = 'overview' | 'trends' | 'issues' | 'performance' | 'repos';

const pages: { key: PageKey; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'trends', label: 'Trends' },
  { key: 'issues', label: 'Issues' },
  { key: 'performance', label: 'Performance' },
  { key: 'repos', label: 'Repos' }
];

const formatDateInput = (value: Date): string => value.toISOString().slice(0, 10);
const toRangeStart = (value: string): string => new Date(`${value}T00:00:00`).toISOString();
const toRangeEnd = (value: string): string => new Date(`${value}T23:59:59.999`).toISOString();

export const App = () => {
  const defaultEnd = new Date();
  const defaultStart = new Date(defaultEnd.getTime() - 30 * 24 * 60 * 60 * 1000);
  const [activePage, setActivePage] = useState<PageKey>('overview');
  const [startDate, setStartDate] = useState<string>(formatDateInput(defaultStart));
  const [endDate, setEndDate] = useState<string>(formatDateInput(defaultEnd));
  const query = useMemo<AnalyticsQuery>(
    () => ({
      start: toRangeStart(startDate),
      end: toRangeEnd(endDate),
      bucket: 'day'
    }),
    [endDate, startDate]
  );

  const handleStartDateChange = (value: string) => {
    setStartDate(value);
    if (value > endDate) {
      setEndDate(value);
    }
  };

  const handleEndDateChange = (value: string) => {
    setEndDate(value);
    if (value < startDate) {
      setStartDate(value);
    }
  };

  const content = useMemo(() => {
    if (activePage === 'trends') {
      return <TrendsPage query={query} />;
    }
    if (activePage === 'issues') {
      return <IssuesPage query={query} />;
    }
    if (activePage === 'performance') {
      return <PerformancePage query={query} />;
    }
    if (activePage === 'repos') {
      return <ReposPage query={query} />;
    }
    return <OverviewPage query={query} />;
  }, [activePage, query]);

  return (
    <main className="app-shell">
      <header className="topbar">
        <h1>PRismAI Dashboard</h1>
        <div className="date-range-controls" role="group" aria-label="Date range filter">
          <label className="date-field">
            <span>Start</span>
            <input
              type="date"
              value={startDate}
              max={endDate}
              onChange={(event) => handleStartDateChange(event.target.value)}
            />
          </label>
          <label className="date-field">
            <span>End</span>
            <input
              type="date"
              value={endDate}
              min={startDate}
              onChange={(event) => handleEndDateChange(event.target.value)}
            />
          </label>
        </div>
        <nav className="nav-tabs" aria-label="Dashboard sections">
          {pages.map((page) => (
            <button
              key={page.key}
              type="button"
              className={page.key === activePage ? 'tab active' : 'tab'}
              onClick={() => setActivePage(page.key)}
            >
              {page.label}
            </button>
          ))}
        </nav>
      </header>
      {content}
    </main>
  );
};
