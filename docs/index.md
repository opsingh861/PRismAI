---
layout: home

hero:
  name: PRismAI
  text: AI-Powered Pull Request Reviews
  tagline: Event-driven, multi-agent code review platform that automatically analyzes PRs for quality, security, and performance issues — and posts structured feedback directly to GitHub.
  actions:
    - theme: brand
      text: Get Started
      link: /guide/getting-started
    - theme: alt
      text: Architecture
      link: /guide/architecture
    - theme: alt
      text: View on GitHub
      link: https://github.com/opsingh861/PRismAI

features:
  - icon: 🤖
    title: Multi-Agent Review DAG
    details: LangGraph-orchestrated pipeline fans out each PR diff to three specialist agents — security, performance, and code quality — running in parallel, then aggregates results into a single ranked review.
  - icon: ⚡
    title: Event-Driven Architecture
    details: Seven decoupled microservices communicate over Apache Kafka, enabling independent scaling, replay-based debugging, and per-repository ordering guarantees.
  - icon: 🔒
    title: Hybrid Security Analysis
    details: SecurityAgent combines seven deterministic HMAC/regex heuristics for instant secret and injection detection with full LLM analysis for nuanced OWASP Top 10 coverage.
  - icon: 💾
    title: Content-Addressable Caching
    details: SHA-256 diff hashing routes identical diffs to a Redis cache, skipping the entire review pipeline. Force-push events automatically invalidate stale cache lineage.
  - icon: 📊
    title: Real-Time Analytics Dashboard
    details: TimescaleDB continuous aggregates power a React dashboard with time-series volume, latency percentiles, issue trends, cache hit rates, and per-repository leaderboards.
  - icon: 🔭
    title: Full-Stack Observability
    details: Every service ships OpenTelemetry distributed traces, Prometheus metrics, and structured Pino JSON logs with correlation IDs propagated across the entire Kafka pipeline.
---
