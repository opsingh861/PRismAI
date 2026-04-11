import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'PRismAI',
  description:
    'Event-driven, multi-agent AI pull request review platform — architecture, API reference, and operational guides.',

  head: [['link', { rel: 'icon', href: '/favicon.ico' }]],

  themeConfig: {
    logo: { light: '/logo-light.svg', dark: '/logo-dark.svg', alt: 'PRismAI' },

    nav: [
      { text: 'Guide', link: '/guide/introduction' },
      { text: 'Services', link: '/services/' },
      { text: 'Agents', link: '/agents/' },
      { text: 'Infrastructure', link: '/infrastructure/kafka' },
      { text: 'API Reference', link: '/api-reference' },
      { text: 'GitHub', link: 'https://github.com/opsingh861/PRismAI' }
    ],

    sidebar: [
      {
        text: 'Guide',
        items: [
          { text: 'Introduction', link: '/guide/introduction' },
          { text: 'Getting Started', link: '/guide/getting-started' },
          { text: 'Configuration', link: '/guide/configuration' },
          { text: 'Architecture', link: '/guide/architecture' }
        ]
      },
      {
        text: 'Services',
        collapsed: false,
        items: [
          { text: 'Overview', link: '/services/' },
          { text: 'Webhook Service', link: '/services/webhook-service' },
          { text: 'Diff Extractor', link: '/services/diff-extractor' },
          { text: 'Review Orchestrator', link: '/services/review-orchestrator' },
          { text: 'VCS Adapter', link: '/services/vcs-adapter' },
          { text: 'Analytics Consumer', link: '/services/analytics-consumer' },
          { text: 'Analytics API', link: '/services/analytics-api' },
          { text: 'Dashboard', link: '/services/dashboard' }
        ]
      },
      {
        text: 'AI Agents',
        collapsed: false,
        items: [
          { text: 'Multi-Agent DAG', link: '/agents/' },
          { text: 'Code Quality Agent', link: '/agents/code-quality' },
          { text: 'Security Agent', link: '/agents/security' },
          { text: 'Performance Agent', link: '/agents/performance' },
          { text: 'Summarizer Agent', link: '/agents/summarizer' }
        ]
      },
      {
        text: 'Infrastructure',
        collapsed: false,
        items: [
          { text: 'Kafka Event Bus', link: '/infrastructure/kafka' },
          { text: 'Intelligent Caching', link: '/infrastructure/caching' },
          { text: 'Database Schema', link: '/infrastructure/database' },
          { text: 'Observability', link: '/infrastructure/observability' }
        ]
      },
      {
        text: 'Reference',
        items: [
          { text: 'HTTP API Reference', link: '/api-reference' },
          { text: 'Contributing', link: '/contributing' }
        ]
      },
      {
        text: 'Architecture Decisions',
        collapsed: true,
        items: [
          { text: 'All ADRs', link: '/decisions/' },
          { text: 'ADR-001 Event Bus (Kafka)', link: '/decisions/adr-001-event-bus' },
          { text: 'ADR-002 Intelligent Caching', link: '/decisions/adr-002-caching' },
          { text: 'ADR-003 TimescaleDB Analytics', link: '/decisions/adr-003-timescaledb' },
          { text: 'ADR-004 Tenant Isolation', link: '/decisions/adr-004-tenant-isolation' },
          { text: 'ADR-005 Hybrid Retrieval', link: '/decisions/adr-005-hybrid-retrieval' },
          { text: 'ADR-006 OpenTelemetry First', link: '/decisions/adr-006-opentelemetry' },
          { text: 'ADR-007 Evaluation Gates', link: '/decisions/adr-007-eval-gates' }
        ]
      }
    ],

    socialLinks: [{ icon: 'github', link: 'https://github.com/opsingh861/PRismAI' }],

    search: { provider: 'local' },

    editLink: {
      pattern: 'https://github.com/opsingh861/PRismAI/edit/main/docs/:path',
      text: 'Edit this page on GitHub'
    },

    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Copyright © 2026 PRismAI Contributors'
    }
  }
});
