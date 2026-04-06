---
title: ADR-004 Strict Tenant Isolation
type: decision
status: stub
updated: 2026-04-06
tags: [adr, security]
---

## Context
Cross-tenant data leakage is a critical risk.

## Decision
Enforce isolation at auth, query, and storage layers.

## Consequences
Higher implementation rigor; stronger trust posture.

