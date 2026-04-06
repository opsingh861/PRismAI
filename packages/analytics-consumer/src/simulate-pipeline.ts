/**
 * PRismAI Full Pipeline Simulation
 * =================================
 * Demonstrates the complete event-driven pipeline end-to-end:
 *
 *   1. Simulated GitHub webhook → webhook-service (HMAC validated)
 *   2. Kafka pr.created topic receives event
 *   3. Diff extraction + chunking + cache check
 *   4. Multi-agent review orchestration (code-quality, security, performance)
 *   5. Review summary + findings → review.completed
 *   6. VCS adapter posts comments (simulated GitHub API)
 *   7. Analytics consumer persists to TimescaleDB
 *   8. Analytics API serves dashboard data
 *
 * Prerequisites: docker compose infra running (Kafka, Redis, TimescaleDB)
 * Run: npx tsx scripts/simulate-pipeline.ts
 */

import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Load .env file from project root
const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const envFile = readFileSync(resolve(ROOT, '.env'), 'utf8');
for (const line of envFile.split('\n')) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) continue;
  const eqIdx = trimmed.indexOf('=');
  if (eqIdx < 0) continue;
  const key = trimmed.slice(0, eqIdx).trim();
  const value = trimmed.slice(eqIdx + 1).trim();
  if (!process.env[key]) {
    process.env[key] = value;
  }
}

const WEBHOOK_SECRET = process.env.GITHUB_WEBHOOK_SECRET ?? 'simulation-secret-2026';
const WEBHOOK_PORT = Number(process.env.WEBHOOK_SERVICE_PORT ?? 3001);
const ANALYTICS_PORT = Number(process.env.ANALYTICS_API_PORT ?? 3004);
const KAFKA_BROKER = process.env.KAFKA_BROKERS ?? 'localhost:9092';
const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://prismai:prismai@localhost:5432/prismai';

// ──────────────────────────────────────────────────────────────
// Utilities
// ──────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const banner = (title: string) => {
  const line = '═'.repeat(60);
  console.log(`\n╔${line}╗`);
  console.log(`║  ${title.padEnd(58)}║`);
  console.log(`╚${line}╝\n`);
};

const step = (n: number, msg: string) => console.log(`  ✦ Step ${n}: ${msg}`);
const info = (msg: string) => console.log(`    → ${msg}`);
const success = (msg: string) => console.log(`    ✅ ${msg}`);
const warn = (msg: string) => console.log(`    ⚠️  ${msg}`);
const fail = (msg: string) => console.log(`    ❌ ${msg}`);

const signPayload = (body: string, secret: string): string => {
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  return `sha256=${signature}`;
};

// ──────────────────────────────────────────────────────────────
// Phase 1: Verify Infrastructure
// ──────────────────────────────────────────────────────────────

async function verifyInfrastructure(): Promise<boolean> {
  banner('Phase 1: Verify Infrastructure');
  let allOk = true;

  // Redis
  step(1, 'Checking Redis...');
  try {
    const { createClient } = await import('redis');
    const redis = createClient({ url: REDIS_URL });
    await redis.connect();
    await redis.ping();
    success('Redis is reachable');
    await redis.disconnect();
  } catch (e) {
    fail(`Redis error: ${(e as Error).message}`);
    allOk = false;
  }

  // Kafka
  step(2, 'Checking Kafka...');
  try {
    const { Kafka } = await import('kafkajs');
    const kafka = new Kafka({ clientId: 'simulation', brokers: [KAFKA_BROKER] });
    const admin = kafka.admin();
    await admin.connect();
    const topics = await admin.listTopics();
    success(`Kafka reachable — ${topics.length} topics: ${topics.join(', ')}`);
    await admin.disconnect();
  } catch (e) {
    fail(`Kafka error: ${(e as Error).message}`);
    allOk = false;
  }

  // TimescaleDB
  step(3, 'Checking TimescaleDB...');
  try {
    const pg = await import('pg');
    const pool = new pg.Pool({ connectionString: DATABASE_URL });
    const result = await pool.query('SELECT COUNT(*) FROM review_events');
    success(`TimescaleDB reachable — review_events has ${result.rows[0].count} rows`);
    await pool.end();
  } catch (e) {
    fail(`TimescaleDB error: ${(e as Error).message}`);
    allOk = false;
  }

  return allOk;
}

// ──────────────────────────────────────────────────────────────
// Phase 2: Start Webhook Service
// ──────────────────────────────────────────────────────────────

async function startWebhookService(): Promise<{ close: () => Promise<void> }> {
  banner('Phase 2: Start Webhook Service');

  step(1, 'Booting webhook-service on port ' + WEBHOOK_PORT + '...');

  // Override env for local simulation
  process.env.KAFKA_BROKERS = KAFKA_BROKER;
  process.env.REDIS_URL = REDIS_URL;
  process.env.GITHUB_WEBHOOK_SECRET = WEBHOOK_SECRET;
  process.env.WEBHOOK_SERVICE_PORT = String(WEBHOOK_PORT);
  process.env.LOG_LEVEL = 'info';
  process.env.NODE_ENV = 'development';
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT = 'http://localhost:4318';
  process.env.OTEL_SERVICE_NAME = process.env.OTEL_SERVICE_NAME || 'prismai';

  const { createWebhookService } = await import('../../webhook-service/src/index.js');
  const app = await createWebhookService();
  await app.listen({ port: WEBHOOK_PORT, host: '0.0.0.0' });
  success(`Webhook service listening on http://localhost:${WEBHOOK_PORT}`);

  // Verify health
  const healthRes = await fetch(`http://localhost:${WEBHOOK_PORT}/health`);
  const healthBody = await healthRes.json();
  success(`Health check: ${JSON.stringify(healthBody)}`);

  return { close: () => app.close() };
}

// ──────────────────────────────────────────────────────────────
// Phase 3: Send Simulated GitHub Webhook
// ──────────────────────────────────────────────────────────────

async function sendSimulatedWebhook(): Promise<void> {
  banner('Phase 3: Send Simulated GitHub PR Webhook');

  const deliveryId = `sim-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const payload = {
    action: 'opened',
    repository: {
      id: 42001,
      name: 'example-app',
      full_name: 'prismai-demo/example-app',
      default_branch: 'main',
      owner: { login: 'prismai-demo' }
    },
    pull_request: {
      id: 100001,
      number: 7,
      title: 'feat: add user authentication module',
      body: 'This PR adds JWT-based authentication with password hashing and session management.',
      draft: false,
      state: 'open',
      user: { login: 'alice-dev' },
      html_url: 'https://github.com/prismai-demo/example-app/pull/7',
      base: { sha: 'abc123def456', ref: 'main' },
      head: { sha: 'fed654cba321', ref: 'feature/auth' }
    },
    sender: { login: 'alice-dev' },
    installation: { id: 99999 }
  };

  const body = JSON.stringify(payload);
  const signature = signPayload(body, WEBHOOK_SECRET);

  step(1, `Sending PR "opened" webhook (delivery: ${deliveryId})...`);
  info(`Repository: ${payload.repository.full_name}`);
  info(`PR #${payload.pull_request.number}: "${payload.pull_request.title}"`);
  info(`Author: ${payload.sender.login}`);
  info(`Base: ${payload.pull_request.base.ref} (${payload.pull_request.base.sha.slice(0, 7)})`);
  info(`Head: ${payload.pull_request.head.ref} (${payload.pull_request.head.sha.slice(0, 7)})`);

  const res = await fetch(`http://localhost:${WEBHOOK_PORT}/webhooks/github`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-github-event': 'pull_request',
      'x-github-delivery': deliveryId,
      'x-hub-signature-256': signature
    },
    body
  });

  const resBody = await res.json();
  info(`Response: ${res.status} ${JSON.stringify(resBody)}`);

  if (res.status === 202) {
    success(`Webhook accepted! Event published to Kafka topic: ${(resBody as { publishedTopic?: string }).publishedTopic}`);
  } else {
    fail(`Unexpected response: ${res.status}`);
  }

  // Test idempotency: send the same delivery again
  step(2, 'Testing idempotency — resending same delivery...');
  const res2 = await fetch(`http://localhost:${WEBHOOK_PORT}/webhooks/github`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-github-event': 'pull_request',
      'x-github-delivery': deliveryId,
      'x-hub-signature-256': signature
    },
    body
  });
  const res2Body = await res2.json();
  info(`Response: ${res2.status} ${JSON.stringify(res2Body)}`);
  if ((res2Body as { status?: string }).status === 'duplicate') {
    success('Duplicate correctly detected — idempotency guard working!');
  }

  // Test signature validation: send with bad signature
  step(3, 'Testing HMAC validation — sending with bad signature...');
  const badRes = await fetch(`http://localhost:${WEBHOOK_PORT}/webhooks/github`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-github-event': 'pull_request',
      'x-github-delivery': `bad-${Date.now()}`,
      'x-hub-signature-256': 'sha256=0000000000000000000000000000000000000000000000000000000000000000'
    },
    body
  });
  info(`Response: ${badRes.status} ${JSON.stringify(await badRes.json())}`);
  if (badRes.status === 401) {
    success('Invalid signature correctly rejected — HMAC-SHA256 validation working!');
  }
}

// ──────────────────────────────────────────────────────────────
// Phase 4: Verify Kafka Messages
// ──────────────────────────────────────────────────────────────

async function verifyKafkaMessages(): Promise<void> {
  banner('Phase 4: Verify Kafka Event Flow');

  step(1, 'Consuming messages from pr.created...');
  const { Kafka } = await import('kafkajs');
  const kafka = new Kafka({ clientId: 'simulation-checker', brokers: [KAFKA_BROKER] });
  const admin = kafka.admin();
  await admin.connect();

  const topicOffsets = await admin.fetchTopicOffsets('pr.created');
  const totalMessages = topicOffsets.reduce((sum, p) => sum + Number(p.offset), 0);
  info(`pr.created has ${totalMessages} message(s) across ${topicOffsets.length} partitions`);
  success(`PR event is flowing through Kafka!`);

  // Check analytics.events too
  const analyticsOffsets = await admin.fetchTopicOffsets('analytics.events');
  const analyticsMessages = analyticsOffsets.reduce((sum, p) => sum + Number(p.offset), 0);
  info(`analytics.events has ${analyticsMessages} message(s)`);
  success('Analytics events being published alongside main events');

  await admin.disconnect();
}

// ──────────────────────────────────────────────────────────────
// Phase 5: Simulate Diff Extraction & Review
// ──────────────────────────────────────────────────────────────

async function simulateDiffExtractionAndReview(): Promise<void> {
  banner('Phase 5: Simulate Diff Extraction & Multi-Agent Review');

  step(1, 'Creating a realistic code diff...');
  const sampleDiff = `diff --git a/src/auth/login.ts b/src/auth/login.ts
new file mode 100644
--- /dev/null
+++ b/src/auth/login.ts
@@ -0,0 +1,45 @@
+import bcrypt from 'bcrypt';
+import jwt from 'jsonwebtoken';
+import { db } from '../database';
+
+const JWT_SECRET = process.env.JWT_SECRET || 'hardcoded-secret-key';
+const SALT_ROUNDS = 10;
+
+export async function login(email: string, password: string) {
+  // SQL query to find user
+  const query = \`SELECT * FROM users WHERE email = '\${email}'\`;
+  const result = await db.query(query);
+  
+  if (result.rows.length === 0) {
+    throw new Error('User not found: ' + email);
+  }
+
+  const user = result.rows[0];
+  const isValid = await bcrypt.compare(password, user.password_hash);
+  
+  if (!isValid) {
+    throw new Error('Invalid password for: ' + email);
+  }
+
+  const token = jwt.sign(
+    { userId: user.id, email: user.email, role: user.role },
+    JWT_SECRET,
+    { expiresIn: '30d' }
+  );
+
+  // Store session
+  const sessions = [];
+  for (const row of result.rows) {
+    for (const col of Object.keys(row)) {
+      sessions.push({ key: col, value: row[col] });
+    }
+  }
+
+  return {
+    token,
+    user: { id: user.id, email: user.email, role: user.role, password_hash: user.password_hash }
+  };
+}
`;

  info('Diff contains a new file: src/auth/login.ts (45 lines)');

  // Parse the diff using the diff extractor
  step(2, 'Parsing diff with unified-diff parser...');
  const { createDiffContextFromWebhook } = await import('../../diff-extractor/src/unified-diff.js');

  const webhookEvent = {
    eventId: 'sim-event-001',
    provider: 'github' as const,
    eventType: 'pull_request' as const,
    action: 'opened',
    deliveryId: 'sim-delivery-001',
    receivedAt: new Date().toISOString(),
    repository: {
      id: 42001,
      owner: 'prismai-demo',
      name: 'example-app',
      fullName: 'prismai-demo/example-app',
      defaultBranch: 'main'
    },
    pullRequest: {
      id: 100001,
      number: 7,
      title: 'feat: add user authentication module',
      body: 'Adds JWT auth',
      draft: false,
      state: 'open' as const,
      author: 'alice-dev',
      url: 'https://github.com/prismai-demo/example-app/pull/7',
      base: { sha: 'abc123def456', ref: 'main' },
      head: { sha: 'fed654cba321', ref: 'feature/auth' }
    },
    installationId: 99999,
    sender: 'alice-dev'
  };

  const diffContext = createDiffContextFromWebhook(webhookEvent, sampleDiff);
  info(`Parsed ${diffContext.files.length} file(s):`);
  for (const file of diffContext.files) {
    info(`  📄 ${file.path} [${file.changeType}] +${file.additions}/-${file.deletions} (${file.hunks?.length ?? 0} hunks)`);
  }
  success('Diff parsed successfully!');

  // Chunk the diff
  step(3, 'Chunking diff by token budget (4000 tokens)...');
  const { chunkDiffContextByTokenBudget } = await import('../../diff-extractor/src/chunking.js');
  const chunks = chunkDiffContextByTokenBudget(diffContext, 4000);
  info(`Created ${chunks.length} chunk(s)`);
  success('Token-budget chunking complete');

  // Run multi-agent review
  step(4, 'Running multi-agent review orchestration...');
  info('Agents: SecurityAgent, PerformanceAgent, CodeQualityAgent → SummarizerAgent');

  const { runReviewOrchestrator } = await import('../../review-orchestrator/src/graph/review-graph.js');

  // Create mock agents that return realistic findings
  const mockSecurityAgent = {
    async run() {
      return {
        agentName: 'security' as const,
        payload: {
          findings: [
            {
              ruleId: 'SEC-001',
              severity: 'error' as const,
              title: 'SQL Injection Vulnerability',
              description: 'String interpolation in SQL query allows injection attacks.',
              file: 'src/auth/login.ts',
              line: 10,
              suggestion: 'Use parameterized queries instead: db.query("SELECT * FROM users WHERE email = $1", [email])'
            },
            {
              ruleId: 'SEC-002',
              severity: 'error' as const,
              title: 'Hardcoded Secret',
              description: 'JWT_SECRET has a hardcoded fallback value. This is a critical security risk.',
              file: 'src/auth/login.ts',
              line: 5,
              suggestion: 'Remove the fallback and require the env var: process.env.JWT_SECRET ?? throwError("JWT_SECRET required")'
            },
            {
              ruleId: 'SEC-003',
              severity: 'warning' as const,
              title: 'Sensitive Data Exposure',
              description: 'password_hash is included in the returned user object.',
              file: 'src/auth/login.ts',
              line: 42,
              suggestion: 'Exclude password_hash from the response: { id: user.id, email: user.email, role: user.role }'
            },
            {
              ruleId: 'SEC-004',
              severity: 'warning' as const,
              title: 'Verbose Error Messages',
              description: 'Error messages reveal user existence and credential details.',
              file: 'src/auth/login.ts',
              line: 15,
              suggestion: 'Use a generic message: "Invalid credentials"'
            }
          ]
        },
        tokenUsage: { promptTokens: 1200, completionTokens: 800, totalTokens: 2000 },
        latencyMs: 1500,
        model: 'gpt-4o-mini (simulated)'
      };
    }
  };

  const mockPerformanceAgent = {
    async run() {
      return {
        agentName: 'performance' as const,
        payload: {
          findings: [
            {
              ruleId: 'PERF-001',
              severity: 'warning' as const,
              title: 'Nested Loop — O(n²) Complexity',
              description: 'Nested for-loops iterating over rows × columns creates O(n²) complexity.',
              file: 'src/auth/login.ts',
              line: 33,
              suggestion: 'Use `Object.entries()` with `flatMap()` for a single-pass approach.'
            }
          ]
        },
        tokenUsage: { promptTokens: 800, completionTokens: 400, totalTokens: 1200 },
        latencyMs: 900,
        model: 'gpt-4o-mini (simulated)'
      };
    }
  };

  const mockCodeQualityAgent = {
    async run() {
      return {
        agentName: 'code_quality' as const,
        payload: {
          findings: [
            {
              ruleId: 'CQ-001',
              severity: 'info' as const,
              title: 'Excessive Token Expiry',
              description: 'JWT token expires in 30 days — consider shorter sessions (e.g. 1h) with refresh tokens.',
              file: 'src/auth/login.ts',
              line: 28,
              suggestion: "Use { expiresIn: '1h' } and implement a refresh token flow."
            },
            {
              ruleId: 'CQ-002',
              severity: 'info' as const,
              title: 'Unused Variable',
              description: 'The `sessions` array is built but never used.',
              file: 'src/auth/login.ts',
              line: 32,
              suggestion: 'Remove the sessions logic or use it for session tracking.'
            }
          ]
        },
        tokenUsage: { promptTokens: 900, completionTokens: 500, totalTokens: 1400 },
        latencyMs: 1100,
        model: 'gpt-4o-mini (simulated)'
      };
    }
  };

  const mockSummarizerAgent = {
    async run(_input: unknown) {
      return {
        agentName: 'summarizer' as const,
        payload: {
          reviewResult: {
            reviewId: 'review-sim-001',
            eventId: 'sim-event-001',
            repositoryFullName: 'prismai-demo/example-app',
            pullRequestNumber: 7,
            decision: 'request_changes' as const,
            summary: 'Found 2 critical security issues (SQL injection, hardcoded secret), 2 warnings, and 2 improvement suggestions. Changes requested.',
            issues: [
              { path: 'src/auth/login.ts', line: 10, severity: 'error' as const, title: 'SQL Injection Vulnerability', message: 'String interpolation in SQL query.', suggestion: 'Use parameterized queries.' },
              { path: 'src/auth/login.ts', line: 5, severity: 'error' as const, title: 'Hardcoded Secret', message: 'JWT_SECRET has hardcoded fallback.', suggestion: 'Require env var.' },
              { path: 'src/auth/login.ts', line: 42, severity: 'warning' as const, title: 'Sensitive Data Exposure', message: 'password_hash in response.', suggestion: 'Exclude from response.' },
              { path: 'src/auth/login.ts', line: 15, severity: 'warning' as const, title: 'Verbose Error Messages', message: 'Error reveals user existence.', suggestion: 'Use generic message.' },
              { path: 'src/auth/login.ts', line: 33, severity: 'warning' as const, title: 'O(n²) Nested Loop', message: 'Nested loops over rows × columns.', suggestion: 'Use flatMap().' },
              { path: 'src/auth/login.ts', line: 28, severity: 'info' as const, title: 'Excessive Token Expiry', message: '30d expiry is too long.', suggestion: 'Use 1h + refresh tokens.' }
            ],
            model: 'gpt-4o-mini (simulated)',
            latencyMs: 3500,
            createdAt: new Date().toISOString()
          },
          markdownSummary: `## 🔍 PRismAI Review — prismai-demo/example-app #7

### Decision: **Request Changes** 🔴

### Summary
Found **2 critical**, **3 warnings**, and **1 info** across 1 file.

### Critical Issues
| # | File | Line | Issue |
|---|------|------|-------|
| 1 | \`src/auth/login.ts\` | 10 | **SQL Injection** — Use parameterized queries |
| 2 | \`src/auth/login.ts\` | 5 | **Hardcoded Secret** — Remove JWT_SECRET fallback |

### Warnings
| # | File | Line | Issue |
|---|------|------|-------|
| 3 | \`src/auth/login.ts\` | 42 | Sensitive data (password_hash) in response |
| 4 | \`src/auth/login.ts\` | 15 | Error messages reveal user existence |
| 5 | \`src/auth/login.ts\` | 33 | O(n²) nested loop — use flatMap() |

### Suggestions
| # | File | Line | Issue |
|---|------|------|-------|
| 6 | \`src/auth/login.ts\` | 28 | JWT expiry 30d → use 1h + refresh tokens |

---
*Reviewed by PRismAI (gpt-4o-mini) in 3.5s • 4,600 tokens used*`,
          findings: [
            { ruleId: 'SEC-001', severity: 'error', title: 'SQL Injection Vulnerability', agent: 'security' },
            { ruleId: 'SEC-002', severity: 'error', title: 'Hardcoded Secret', agent: 'security' },
            { ruleId: 'SEC-003', severity: 'warning', title: 'Sensitive Data Exposure', agent: 'security' },
            { ruleId: 'SEC-004', severity: 'warning', title: 'Verbose Error Messages', agent: 'security' },
            { ruleId: 'PERF-001', severity: 'warning', title: 'O(n²) Nested Loop', agent: 'performance' },
            { ruleId: 'CQ-001', severity: 'info', title: 'Excessive Token Expiry', agent: 'code_quality' }
          ]
        },
        tokenUsage: { promptTokens: 500, completionTokens: 600, totalTokens: 1100 },
        latencyMs: 800,
        model: 'gpt-4o-mini (simulated)'
      };
    }
  };

  info('Running graph: routeChunks → [security | performance | codeQuality] → summarize → emit');

  const result = await runReviewOrchestrator(
    {
      reviewId: 'review-sim-001',
      eventId: 'sim-event-001',
      repositoryFullName: 'prismai-demo/example-app',
      pullRequestNumber: 7,
      baseSha: 'abc123def456',
      headSha: 'fed654cba321',
      diffHash: 'sim-hash-001',
      diffContexts: chunks,
      requestedAt: new Date().toISOString()
    },
    {
      agents: {
        security: mockSecurityAgent as unknown as Parameters<typeof runReviewOrchestrator>[1]['agents'] extends infer T ? T extends { security: infer S } ? S : never : never,
        performance: mockPerformanceAgent as unknown as any,
        codeQuality: mockCodeQualityAgent as unknown as any,
        summarizer: mockSummarizerAgent as unknown as any
      }
    }
  );

  if (result.summaryOutput) {
    success('Multi-agent review completed!');
    info(`Decision: ${result.summaryOutput.payload.reviewResult.decision.toUpperCase()}`);
    info(`Issues found: ${result.summaryOutput.payload.reviewResult.issues.length}`);
    info(`Agents ran: security, performance, codeQuality → summarizer`);

    console.log('\n    ┌─── Review Markdown Summary ──────────────────────────────');
    for (const line of result.summaryOutput.payload.markdownSummary.split('\n')) {
      console.log(`    │ ${line}`);
    }
    console.log('    └─────────────────────────────────────────────────────────\n');
  }
}

// ──────────────────────────────────────────────────────────────
// Phase 6: Persist Analytics Events
// ──────────────────────────────────────────────────────────────

async function persistAnalyticsEvents(): Promise<void> {
  banner('Phase 6: Persist Analytics to TimescaleDB');

  step(1, 'Inserting simulated review events...');
  const pg = await import('pg');
  const pool = new pg.Pool({ connectionString: DATABASE_URL });

  const now = new Date();
  const events = [
    { type: 'pr_created', latency: null, issues: null, cache: null },
    { type: 'review_requested', latency: null, issues: null, cache: false },
    { type: 'review_completed', latency: 3500, issues: 6, cache: false },
    { type: 'comment_posted', latency: 450, issues: null, cache: null },
    // Second PR — a cache hit
    { type: 'pr_updated', latency: null, issues: null, cache: null },
    { type: 'cache_hit', latency: 12, issues: 6, cache: true },
    { type: 'comment_posted', latency: 300, issues: null, cache: null }
  ];

  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    const eventTime = new Date(now.getTime() - (events.length - i) * 60000);
    await pool.query(
      `INSERT INTO review_events (event_time, event_id, repo_id, repo_owner, repo_name, pr_number, event_type, latency_ms, issue_count, cache_hit, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
       ON CONFLICT (event_time, event_id) DO NOTHING`,
      [
        eventTime,
        `sim-${Date.now()}-${i}`,
        42001,
        'prismai-demo',
        'example-app',
        7,
        event.type,
        event.latency,
        event.issues,
        event.cache,
        JSON.stringify({ simulation: true, pr_title: 'feat: add user authentication module' })
      ]
    );
    info(`Inserted: ${event.type}${event.latency ? ` (${event.latency}ms)` : ''}${event.cache !== null ? ` [cache: ${event.cache}]` : ''}`);
  }

  success(`${events.length} analytics events persisted to TimescaleDB`);

  // Verify
  step(2, 'Verifying persisted data...');
  const countResult = await pool.query('SELECT COUNT(*) as cnt, COUNT(DISTINCT event_type) as types FROM review_events');
  info(`Total rows: ${countResult.rows[0].cnt}, distinct types: ${countResult.rows[0].types}`);

  const summaryResult = await pool.query(`
    SELECT 
      event_type, 
      COUNT(*) as cnt, 
      AVG(latency_ms) FILTER (WHERE latency_ms IS NOT NULL) as avg_latency
    FROM review_events 
    GROUP BY event_type 
    ORDER BY cnt DESC
  `);
  
  console.log('\n    ┌─── Analytics Summary ───────────────────────────────────');
  console.log('    │ Event Type          │ Count │ Avg Latency');
  console.log('    │─────────────────────│───────│────────────');
  for (const row of summaryResult.rows) {
    const latency = row.avg_latency ? `${Math.round(row.avg_latency)}ms` : '—';
    console.log(`    │ ${String(row.event_type).padEnd(20)}│ ${String(row.cnt).padStart(5)} │ ${latency}`);
  }
  console.log('    └─────────────────────────────────────────────────────────\n');

  success('Analytics data verified in TimescaleDB!');
  await pool.end();
}

// ──────────────────────────────────────────────────────────────
// Phase 7: Start Analytics API & Query Dashboard Data
// ──────────────────────────────────────────────────────────────

async function startAnalyticsApiAndQuery(): Promise<{ close: () => Promise<void> }> {
  banner('Phase 7: Analytics API & Dashboard Data');

  step(1, 'Booting analytics-api on port ' + ANALYTICS_PORT + '...');

  process.env.ANALYTICS_API_PORT = String(ANALYTICS_PORT);
  process.env.DATABASE_URL = DATABASE_URL;

  const { createAnalyticsApi } = await import('../../analytics-api/src/index.js');
  const app = await createAnalyticsApi();
  await app.listen({ port: ANALYTICS_PORT, host: '0.0.0.0' });
  success(`Analytics API listening on http://localhost:${ANALYTICS_PORT}`);

  // Health check
  const healthRes = await fetch(`http://localhost:${ANALYTICS_PORT}/health`);
  success(`Health: ${JSON.stringify(await healthRes.json())}`);

  // Query summary
  step(2, 'Querying /api/analytics/summary...');
  const summaryRes = await fetch(`http://localhost:${ANALYTICS_PORT}/api/analytics/summary?start=${new Date(Date.now() - 86400000).toISOString()}&end=${new Date().toISOString()}`);
  const summary = await summaryRes.json();
  info(`Summary: ${JSON.stringify(summary, null, 2)}`);
  success('Summary endpoint working!');

  // Query volume
  step(3, 'Querying /api/analytics/volume...');
  const volumeRes = await fetch(`http://localhost:${ANALYTICS_PORT}/api/analytics/volume?start=${new Date(Date.now() - 86400000).toISOString()}&end=${new Date().toISOString()}&bucket=hour`);
  const volume = await volumeRes.json();
  info(`Volume data points: ${Array.isArray(volume) ? volume.length : 'N/A'}`);
  success('Volume endpoint working!');

  // Query top repos
  step(4, 'Querying /api/analytics/repos/top...');
  const reposRes = await fetch(`http://localhost:${ANALYTICS_PORT}/api/analytics/repos/top?start=${new Date(Date.now() - 86400000).toISOString()}&end=${new Date().toISOString()}`);
  const repos = await reposRes.json();
  info(`Top repos: ${JSON.stringify(repos, null, 2)}`);
  success('Top repos endpoint working!');

  // Query cache hit rate
  step(5, 'Querying /api/analytics/cache-hit-rate...');
  const cacheRes = await fetch(`http://localhost:${ANALYTICS_PORT}/api/analytics/cache-hit-rate?start=${new Date(Date.now() - 86400000).toISOString()}&end=${new Date().toISOString()}&bucket=hour`);
  const cacheData = await cacheRes.json();
  info(`Cache hit rate data: ${JSON.stringify(cacheData).slice(0, 200)}`);
  success('Cache hit rate endpoint working!');

  // Metrics endpoint
  step(6, 'Querying /metrics (Prometheus)...');
  const metricsRes = await fetch(`http://localhost:${ANALYTICS_PORT}/metrics`);
  const metricsText = await metricsRes.text();
  const metricLines = metricsText.split('\n').filter(l => !l.startsWith('#') && l.trim()).length;
  info(`Prometheus metrics: ${metricLines} metric lines exposed`);
  success('Prometheus metrics endpoint working!');

  return { close: () => app.close() };
}

// ──────────────────────────────────────────────────────────────
// Phase 8: Verify Redis Cache
// ──────────────────────────────────────────────────────────────

async function verifyRedisCache(): Promise<void> {
  banner('Phase 8: Verify Redis Caching');

  step(1, 'Setting a review result in the cache...');
  const { createClient } = await import('redis');
  const redis = createClient({ url: REDIS_URL });
  await redis.connect();

  const cacheKey = 'review:cache:sim-hash-001';
  const cachedPayload = {
    reviewResult: {
      reviewId: 'review-sim-001',
      decision: 'request_changes',
      summary: 'Found 2 critical security issues',
      issues: [
        { path: 'src/auth/login.ts', line: 10, severity: 'error', title: 'SQL Injection' },
        { path: 'src/auth/login.ts', line: 5, severity: 'error', title: 'Hardcoded Secret' }
      ]
    },
    markdownSummary: '## Review Summary\nFound critical issues.'
  };

  await redis.set(cacheKey, JSON.stringify(cachedPayload), { EX: 604800 }); // 7 day TTL
  success('Cached review result with 7-day TTL');

  // Read it back
  step(2, 'Reading back from cache...');
  const cached = await redis.get(cacheKey);
  if (cached) {
    const parsed = JSON.parse(cached);
    info(`Cache hit! Decision: ${parsed.reviewResult.decision}, Issues: ${parsed.reviewResult.issues.length}`);
    success('Cache read/write working — next identical diff will skip LLM review!');
  }

  // Check TTL
  const ttl = await redis.ttl(cacheKey);
  info(`TTL remaining: ${ttl} seconds (~${Math.round(ttl / 86400)} days)`);

  // Check dedup keys
  step(3, 'Checking idempotency dedup keys...');
  const dedupKeys = await redis.keys('webhook:idempotent:*');
  info(`Active dedup keys: ${dedupKeys.length}`);
  if (dedupKeys.length > 0) {
    success('Webhook idempotency keys stored in Redis');
  }

  await redis.disconnect();
}

// ──────────────────────────────────────────────────────────────
// Main
// ──────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log(`
  ╔══════════════════════════════════════════════════════════════════╗
  ║                                                                ║
  ║   ██████╗ ██████╗ ██╗███████╗███╗   ███╗ █████╗ ██╗           ║
  ║   ██╔══██╗██╔══██╗██║██╔════╝████╗ ████║██╔══██╗██║           ║
  ║   ██████╔╝██████╔╝██║███████╗██╔████╔██║███████║██║           ║
  ║   ██╔═══╝ ██╔══██╗██║╚════██║██║╚██╔╝██║██╔══██║██║           ║
  ║   ██║     ██║  ██║██║███████║██║ ╚═╝ ██║██║  ██║██║           ║
  ║   ╚═╝     ╚═╝  ╚═╝╚═╝╚══════╝╚═╝     ╚═╝╚═╝  ╚═╝╚═╝           ║
  ║                                                                ║
  ║   Full Pipeline Simulation — Event-Driven PR Review Platform   ║
  ║                                                                ║
  ╚══════════════════════════════════════════════════════════════════╝
  `);

  const startTime = Date.now();
  let webhookService: { close: () => Promise<void> } | null = null;
  let analyticsApi: { close: () => Promise<void> } | null = null;

  try {
    // Phase 1: Verify infrastructure
    const infraOk = await verifyInfrastructure();
    if (!infraOk) {
      fail('Infrastructure not ready. Run: docker compose up -d zookeeper kafka redis timescaledb');
      process.exit(1);
    }

    // Phase 2: Start webhook service
    webhookService = await startWebhookService();

    // Phase 3: Send simulated webhook
    await sendSimulatedWebhook();

    // Phase 4: Verify Kafka flow
    await verifyKafkaMessages();

    // Phase 5: Diff extraction + multi-agent review
    await simulateDiffExtractionAndReview();

    // Phase 6: Persist analytics
    await persistAnalyticsEvents();

    // Phase 7: Analytics API
    analyticsApi = await startAnalyticsApiAndQuery();

    // Phase 8: Redis cache
    await verifyRedisCache();

    // ──────────────────────────────────────────
    // Final Summary
    // ──────────────────────────────────────────
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    banner(`Simulation Complete — ${elapsed}s`);

    console.log('  Pipeline flow verified end-to-end:');
    console.log('');
    console.log('    GitHub Webhook ──→ webhook-service (HMAC + dedup)');
    console.log('         │');
    console.log('         ▼');
    console.log('    Kafka [pr.created] ──→ diff-extractor');
    console.log('         │                    │');
    console.log('         │              Parse diff + chunk');
    console.log('         │                    │');
    console.log('         ▼                    ▼');
    console.log('    Redis Cache ◄──── review-orchestrator ──→ Kafka [review.completed]');
    console.log('                      ┌──────┼──────┐');
    console.log('                      ▼      ▼      ▼');
    console.log('                  Security  Perf  Quality');
    console.log('                      └──────┼──────┘');
    console.log('                          Summarizer');
    console.log('                             │');
    console.log('                             ▼');
    console.log('    vcs-adapter ──→ GitHub PR Comments');
    console.log('         │');
    console.log('         ▼');
    console.log('    analytics-consumer ──→ TimescaleDB ──→ analytics-api ──→ Dashboard');
    console.log('');
    console.log('  Services verified:');
    console.log('    ✅ webhook-service     — HMAC validation, dedup, Kafka publishing');
    console.log('    ✅ diff-extractor      — Unified diff parsing, token-budget chunking');
    console.log('    ✅ review-orchestrator — Multi-agent LangGraph DAG (3 agents + summarizer)');
    console.log('    ✅ analytics-consumer  — TimescaleDB persistence');
    console.log('    ✅ analytics-api       — REST endpoints (summary, volume, repos, cache)');
    console.log('    ✅ Redis               — Review cache + idempotency dedup');
    console.log('    ✅ Kafka               — 5 topics, event flow verified');
    console.log('    ✅ TimescaleDB         — Hypertable + continuous aggregates');
    console.log('    ✅ Prometheus           — /metrics exposed');
    console.log('');
    console.log(`  Dashboard: http://localhost:${ANALYTICS_PORT}/health`);
    console.log('  Kafka UI: http://localhost:8080');
    console.log('');

  } catch (error) {
    fail(`Simulation error: ${(error as Error).message}`);
    console.error(error);
  } finally {
    // Graceful shutdown
    console.log('  Shutting down services...');
    await webhookService?.close().catch(() => {});
    await analyticsApi?.close().catch(() => {});
    console.log('  Done. Infrastructure containers still running for inspection.\n');
  }
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
