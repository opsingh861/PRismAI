# Getting Started

This guide walks you through running PRismAI locally using Docker Compose — the fastest way to get the full stack up.

## Prerequisites

| Tool | Minimum version |
|---|---|
| Docker + Docker Compose | 24+ |
| Node.js | 20 LTS |
| pnpm | 9.12+ |
| Git | any |

A **GitHub App** is required to authenticate API calls and receive webhooks. See [Creating a GitHub App](#creating-a-github-app) below.

## 1. Clone and install

```bash
git clone https://github.com/opsingh861/PRismAI.git
cd PRismAI
pnpm install
```

## 2. Configure environment

Copy the example environment file and fill in your secrets:

```bash
cp .env.example .env
```

Edit `.env` and set the following required values:

```dotenv
# GitHub App credentials
GITHUB_WEBHOOK_SECRET=your-webhook-secret
GITHUB_APP_ID=123456
GITHUB_APP_PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----"
GITHUB_INSTALLATION_ID=78901234

# LLM provider (choose one)
LLM_PROVIDER=openai
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o-mini
```

::: tip Using Ollama instead of OpenAI
Set `LLM_PROVIDER=ollama` and ensure Ollama is running at the URL in `OLLAMA_BASE_URL`. No API key needed.
:::

::: tip Private key formatting
The `GITHUB_APP_PRIVATE_KEY` value must have literal `\n` characters (not actual newlines) when stored in `.env`. The service normalizes them at startup.
:::

## 3. Start the stack

```bash
docker compose up -d --build
```

This starts all 12 containers: Kafka, Zookeeper, Redis, TimescaleDB, Prometheus, Grafana, and all six application services.

## 4. Provision Kafka topics

After the broker is healthy, create the five required topics:

```powershell
# Windows (PowerShell)
.\scripts\provision-kafka-topics.ps1
```

```bash
# Linux / macOS — run the equivalent kafka-topics commands
docker exec prismai-kafka kafka-topics.sh --bootstrap-server localhost:9092 \
  --create --if-not-exists --topic pr.created --partitions 4 --replication-factor 1

docker exec prismai-kafka kafka-topics.sh --bootstrap-server localhost:9092 \
  --create --if-not-exists --topic pr.updated --partitions 4 --replication-factor 1

docker exec prismai-kafka kafka-topics.sh --bootstrap-server localhost:9092 \
  --create --if-not-exists --topic review.requested --partitions 4 --replication-factor 1

docker exec prismai-kafka kafka-topics.sh --bootstrap-server localhost:9092 \
  --create --if-not-exists --topic review.completed --partitions 4 --replication-factor 1

docker exec prismai-kafka kafka-topics.sh --bootstrap-server localhost:9092 \
  --create --if-not-exists --topic analytics.events --partitions 4 --replication-factor 1
```

## 5. Run database migrations

```bash
pnpm --filter @prismai/analytics-consumer migrate
```

## 6. Verify everything is running

| URL | What you should see |
|---|---|
| `http://localhost:3000` | Analytics dashboard |
| `http://localhost:3001/health` | `{"ok":true}` |
| `http://localhost:3004/health` | `{"ok":true}` |
| `http://localhost:9090` | Prometheus UI |
| `http://localhost:3005` | Grafana (admin/admin) |
| `http://localhost:8080` | Kafka UI |

## 7. Connect your GitHub repository

In your GitHub App settings, add a webhook pointing to your exposed PRismAI instance:

- **URL**: `https://your-domain/webhooks/github`
- **Content type**: `application/json`
- **Secret**: the same value as `GITHUB_WEBHOOK_SECRET`
- **Events**: select **Pull requests**

For local development, use [smee.io](https://smee.io) or [ngrok](https://ngrok.com) to forward webhooks to `http://localhost:3001/webhooks/github`.

## Creating a GitHub App

1. Go to **GitHub → Settings → Developer settings → GitHub Apps → New GitHub App**
2. Set the callback / webhook URL to your PRismAI webhook endpoint
3. Grant these **Repository permissions**:
   - Contents: **Read**
   - Pull requests: **Read & Write**
   - Checks: **Read & Write**
4. Subscribe to the **Pull request** event
5. After creation, download the private key and note the App ID
6. Install the app on the target repositories and note the Installation ID

## Running tests

```bash
pnpm test
```

Runs the full Vitest suite across all packages (unit tests, integration tests, dashboard component tests).

## Development workflow

```bash
# Type-check all packages
pnpm typecheck

# Lint all packages
pnpm lint

# Format all files
pnpm format:write

# Build all packages
pnpm build
```

## Stopping the stack

```bash
docker compose down          # stop containers, keep volumes
docker compose down -v       # stop containers and delete all data
```
