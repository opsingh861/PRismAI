# ADR-004: Strict Tenant Isolation

**Status:** Accepted  
**Date:** 2026-04-06

## Context

When PRismAI is deployed as a multi-tenant service (serving multiple organizations or GitHub App installations), cross-tenant data leakage is a critical security risk. Review contents, diff data, and analytics must never be visible across organizational boundaries.

## Decision

Enforce isolation at three layers:

1. **Authentication layer**: each GitHub App installation is scoped to specific repositories; the `installationId` in credentials limits API access to permitted repos
2. **Query layer**: all database queries include a `repo_id` or `repo_owner` predicate; no wildcard cross-tenant queries are permitted
3. **Storage layer**: Redis cache keys are namespaced by diff hash (content-addressable, not tenant-scoped), but cache values do not contain data from other repos

## Consequences

- Higher implementation rigor required for all new query paths
- Stronger security posture for multi-tenant deployments
- Periodic audit required to verify no query paths bypass tenant filters
