# ADR-003: Analytics Storage on TimescaleDB

**Status:** Accepted  
**Date:** 2026-04-06

## Context

PRismAI analytics needs:
- High-ingest, append-friendly event storage
- Time-window aggregations for dashboard reads
- SQL-level filtering by repository and time
- Compatibility with existing Postgres tooling and operational model

The implementation persists analytics events in `review_events` and serves API queries from a continuous aggregate (`repo_stats`) plus selective raw-table reads for percentiles.

## Decision

Use **TimescaleDB (PostgreSQL + hypertables + continuous aggregates)** as the analytics system of record for PR/review telemetry events.

Specifically:
- Store raw events in hypertable `review_events`
- Maintain hourly rollups in `repo_stats` continuous aggregate (refreshed every 5 minutes)
- Keep Redis as a cache/counter sidecar, not the source of truth

## Consequences

### Positive
- Operationally simple (Postgres-compatible stack)
- Efficient time-range queries and incremental aggregate refresh
- Strong fit for existing analytics API query model
- Raw + aggregate model supports both forensic and dashboard use cases

### Trade-offs
- Requires Timescale extension lifecycle management
- Continuous aggregate lag window (configured with 5-minute end offset)
- High-cardinality dimensions beyond repo/time may require additional rollups and index tuning
