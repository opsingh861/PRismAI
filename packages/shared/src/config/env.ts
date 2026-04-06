import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.string().default('info'),
  WEBHOOK_SERVICE_PORT: z.coerce.number().int().positive().default(3001),
  WEBHOOK_SERVICE_METRICS_PORT: z.coerce.number().int().positive().default(9101),
  DIFF_EXTRACTOR_PORT: z.coerce.number().int().positive().default(3002),
  DIFF_EXTRACTOR_METRICS_PORT: z.coerce.number().int().positive().default(9102),
  REVIEW_ORCHESTRATOR_PORT: z.coerce.number().int().positive().default(3003),
  REVIEW_ORCHESTRATOR_METRICS_PORT: z.coerce.number().int().positive().default(9103),
  ANALYTICS_API_PORT: z.coerce.number().int().positive().default(3004),
  ANALYTICS_CONSUMER_METRICS_PORT: z.coerce.number().int().positive().default(9104),
  DASHBOARD_PORT: z.coerce.number().int().positive().default(3000),
  DASHBOARD_METRICS_PORT: z.coerce.number().int().positive().default(9105),
  VCS_ADAPTER_METRICS_PORT: z.coerce.number().int().positive().default(9106),
  KAFKA_BROKERS: z.string().min(1),
  KAFKA_CLIENT_ID: z.string().min(1),
  KAFKA_GROUP_ID: z.string().min(1),
  KAFKA_TOPIC_PR_CREATED: z.string().min(1),
  KAFKA_TOPIC_PR_UPDATED: z.string().min(1),
  KAFKA_TOPIC_REVIEW_REQUESTED: z.string().min(1),
  KAFKA_TOPIC_REVIEW_COMPLETED: z.string().min(1),
  KAFKA_TOPIC_ANALYTICS_EVENTS: z.string().min(1),
  REDIS_URL: z.string().url(),
  CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(604800),
  DATABASE_URL: z.string().min(1),
  TIMESCALE_SSL: z.string().default('false').transform(v => v === 'true' || v === '1'),
  GITHUB_WEBHOOK_SECRET: z.string().min(1),
  GITHUB_APP_ID: z.string().min(1),
  GITHUB_APP_PRIVATE_KEY: z.string().min(1),
  GITHUB_INSTALLATION_ID: z.string().min(1),
  LLM_PROVIDER: z.enum(['openai', 'ollama', 'vllm']).default('openai'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().url().optional(),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  OLLAMA_MODEL: z.string().default('llama3.1'),
  OLLAMA_BASE_URL: z.string().url().optional(),
  VLLM_MODEL: z.string().default('meta-llama/Llama-3.1-8B-Instruct'),
  VLLM_API_KEY: z.string().optional(),
  VLLM_BASE_URL: z.string().url().optional(),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  LLM_MAX_RETRIES: z.coerce.number().int().min(0).default(3),
  LLM_INITIAL_BACKOFF_MS: z.coerce.number().int().positive().default(300),
  LLM_MAX_BACKOFF_MS: z.coerce.number().int().positive().default(5000),
  MAX_TOKENS_PER_CHUNK: z.coerce.number().int().positive().default(4000),
  OTEL_SERVICE_NAME: z.string().min(1),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().optional()
});

export type Env = z.infer<typeof envSchema>;

export const parseEnv = (input: NodeJS.ProcessEnv): Env => envSchema.parse(input);

export const getEnv = (): Env => parseEnv(process.env);

