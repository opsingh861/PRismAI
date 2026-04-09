CREATE MATERIALIZED VIEW IF NOT EXISTS repo_stats
WITH (timescaledb.continuous) AS
SELECT
  time_bucket(INTERVAL '1 hour', event_time) AS bucket,
  repo_id,
  repo_owner,
  repo_name,
  COUNT(*) AS volume_events,
  COUNT(*) FILTER (WHERE event_type = 'review_completed') AS reviews_completed,
  SUM(COALESCE(issue_count, 0)) FILTER (WHERE event_type = 'review_completed') AS issues_found,
  AVG(latency_ms) FILTER (WHERE latency_ms IS NOT NULL) AS avg_latency_ms,
  MAX(latency_ms) FILTER (WHERE latency_ms IS NOT NULL) AS max_latency_ms,
  COUNT(*) FILTER (WHERE cache_hit IS TRUE) AS cache_hits,
  COUNT(*) FILTER (WHERE cache_hit IS FALSE) AS cache_misses
FROM review_events
GROUP BY bucket, repo_id, repo_owner, repo_name
WITH NO DATA;

CREATE INDEX IF NOT EXISTS idx_repo_stats_bucket
  ON repo_stats (bucket DESC);

CREATE INDEX IF NOT EXISTS idx_repo_stats_repo_bucket
  ON repo_stats (repo_id, bucket DESC);

SELECT add_continuous_aggregate_policy(
  'repo_stats',
  start_offset => INTERVAL '30 days',
  end_offset => INTERVAL '5 minutes',
  schedule_interval => INTERVAL '5 minutes',
  if_not_exists => TRUE
);
