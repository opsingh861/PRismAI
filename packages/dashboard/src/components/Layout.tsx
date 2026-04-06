import type { ReactNode } from 'react';

type LayoutProps = {
  error?: string | null;
  isRefreshing?: boolean;
  lastUpdated?: Date | null;
  loading?: boolean;
  title: string;
  children: ReactNode;
};

export const Layout = ({
  title,
  loading = false,
  error = null,
  lastUpdated = null,
  isRefreshing = false,
  children
}: LayoutProps) => {
  const showStatus = loading || Boolean(error) || Boolean(lastUpdated);

  return (
    <section className="page">
      <h2>{title}</h2>
      {showStatus ? (
        <div className="page-status-row">
          {loading ? (
            <p className="page-status">Loading data...</p>
          ) : error ? (
            <p className="page-status error" role="alert">
              {error}
            </p>
          ) : (
            <p className="page-status">
              Updated {lastUpdated?.toLocaleTimeString()}
              {isRefreshing ? ' (refreshing...)' : ''}
            </p>
          )}
        </div>
      ) : null}
      {children}
    </section>
  );
};
