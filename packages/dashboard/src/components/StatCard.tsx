type StatCardProps = {
  label: string;
  value: string;
};

export const StatCard = ({ label, value }: StatCardProps) => (
  <article className="stat-card">
    <p className="stat-label">{label}</p>
    <p className="stat-value">{value}</p>
  </article>
);
