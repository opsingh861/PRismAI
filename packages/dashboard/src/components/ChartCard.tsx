import type { ReactNode } from 'react';

type ChartCardProps = {
  title: string;
  children: ReactNode;
};

export const ChartCard = ({ title, children }: ChartCardProps) => (
  <article className="chart-card">
    <h3>{title}</h3>
    <div className="chart-container">{children}</div>
  </article>
);
