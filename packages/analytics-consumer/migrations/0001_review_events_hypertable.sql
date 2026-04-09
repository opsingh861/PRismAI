CREATE EXTENSION IF NOT EXISTS timescaledb;

CREATE TABLE IF NOT EXISTS review_events (
  event_time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  event_id TEXT NOT NULL,
  repo_id BIGINT NOT NULL,
  repo_owner TEXT NOT NULL,
  repo_name TEXT NOT NULL,
  pr_number INTEGER,
  event_type TEXT NOT NULL,
  latency_ms DOUBLE PRECISION,
  issue_count INTEGER,
  cache_hit BOOLEAN,
  payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT review_events_pkey PRIMARY KEY (event_time, event_id),
  CONSTRAINT review_events_type_check CHECK (
    event_type IN (
      'pr_created',
      'pr_updated',
      'review_requested',
      'review_completed',
      'cache_hit',
      'cache_miss',
      'comment_posted'
    )
  )
);

SELECT create_hypertable(
  'review_events',
  'event_time',
  if_not_exists => TRUE,
  migrate_data => TRUE
);

CREATE INDEX IF NOT EXISTS idx_review_events_repo_time
  ON review_events (repo_id, event_time DESC);

CREATE INDEX IF NOT EXISTS idx_review_events_type_time
  ON review_events (event_type, event_time DESC);

CREATE INDEX IF NOT EXISTS idx_review_events_cache_hit_time
  ON review_events (cache_hit, event_time DESC)
  WHERE cache_hit IS NOT NULL;
