export type LlmProvider = 'openai' | 'ollama' | 'vllm';

export type LlmRole = 'system' | 'user' | 'assistant';

export interface LlmMessage {
  role: LlmRole;
  content: string;
}

export interface LlmPrompt {
  messages: readonly LlmMessage[];
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  stop?: readonly string[];
}

export interface LlmUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface LlmUsageTotals extends LlmUsage {
  calls: number;
}

export interface LlmResponse {
  provider: LlmProvider;
  model: string;
  text: string;
  finishReason: string | undefined;
  usage: LlmUsage;
}

export interface LlmClient {
  readonly provider: LlmProvider;
  generate(prompt: LlmPrompt): Promise<LlmResponse>;
  getUsage(): LlmUsageTotals;
}

interface RetryConfig {
  maxRetries: number;
  initialBackoffMs: number;
  maxBackoffMs: number;
}

interface RequestConfig {
  timeoutMs: number;
}

interface ClientConfig {
  provider: LlmProvider;
  model: string;
  baseUrl: string;
  apiKey: string | undefined;
  retry: RetryConfig;
  request: RequestConfig;
}

interface CreateLlmClientOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

interface OpenAiChatCompletionChoice {
  message?: {
    content?: string | Array<{ type: string; text?: string }>;
  };
  finish_reason?: string;
}

interface OpenAiChatCompletionResponse {
  model?: string;
  choices?: OpenAiChatCompletionChoice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

interface OllamaChatResponse {
  model?: string;
  message?: {
    content?: string;
  };
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
}

const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com';
const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
const DEFAULT_VLLM_BASE_URL = 'http://127.0.0.1:8000';

const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
const DEFAULT_OLLAMA_MODEL = 'llama3.1';
const DEFAULT_VLLM_MODEL = 'meta-llama/Llama-3.1-8B-Instruct';

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_INITIAL_BACKOFF_MS = 300;
const DEFAULT_MAX_BACKOFF_MS = 5_000;

class LlmClientError extends Error {
  readonly provider: LlmProvider;
  readonly statusCode?: number;
  readonly retryable: boolean;

  constructor(
    provider: LlmProvider,
    message: string,
    options: { statusCode?: number; retryable: boolean; cause?: unknown }
  ) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = 'LlmClientError';
    this.provider = provider;
    if (options.statusCode !== undefined) {
      this.statusCode = options.statusCode;
    }
    this.retryable = options.retryable;
  }
}

export const createLlmClient = (options: CreateLlmClientOptions = {}): LlmClient => {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const config = buildClientConfig(env);

  const totals: LlmUsageTotals = {
    calls: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0
  };

  return {
    provider: config.provider,
    async generate(prompt: LlmPrompt): Promise<LlmResponse> {
      const response = await executeWithRetry(
        () => generateByProvider(config, fetchImpl, prompt),
        config.provider,
        config.retry
      );

      totals.calls += 1;
      totals.promptTokens += response.usage.promptTokens;
      totals.completionTokens += response.usage.completionTokens;
      totals.totalTokens += response.usage.totalTokens;

      return response;
    },
    getUsage(): LlmUsageTotals {
      return { ...totals };
    }
  };
};

const executeWithRetry = async <T>(
  operation: () => Promise<T>,
  provider: LlmProvider,
  retryConfig: RetryConfig
): Promise<T> => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      const normalized = normalizeError(error, provider);
      const canRetry = normalized.retryable && attempt < retryConfig.maxRetries;
      if (!canRetry) {
        throw normalized;
      }

      const backoffMs = Math.min(
        retryConfig.initialBackoffMs * 2 ** attempt,
        retryConfig.maxBackoffMs
      );
      await sleep(backoffMs);
    }
  }
};

const generateByProvider = async (
  config: ClientConfig,
  fetchImpl: typeof fetch,
  prompt: LlmPrompt
): Promise<LlmResponse> => {
  if (prompt.messages.length === 0) {
    throw new LlmClientError(config.provider, 'Prompt must include at least one message', {
      retryable: false
    });
  }

  switch (config.provider) {
    case 'openai':
    case 'vllm':
      return generateOpenAiCompatible(config, fetchImpl, prompt);
    case 'ollama':
      return generateOllama(config, fetchImpl, prompt);
    default: {
      const exhaustiveProvider: never = config.provider;
      throw new LlmClientError(exhaustiveProvider, 'Unsupported LLM provider', { retryable: false });
    }
  }
};

const generateOpenAiCompatible = async (
  config: ClientConfig,
  fetchImpl: typeof fetch,
  prompt: LlmPrompt
): Promise<LlmResponse> => {
  const url = `${trimTrailingSlash(config.baseUrl)}/v1/chat/completions`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.apiKey) {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }

  const response = await requestJson<OpenAiChatCompletionResponse>(
    fetchImpl,
    config.provider,
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: config.model,
        messages: prompt.messages,
        temperature: prompt.temperature,
        max_tokens: prompt.maxTokens,
        top_p: prompt.topP,
        stop: prompt.stop
      })
    },
    config.request.timeoutMs
  );

  const choice = response.choices?.[0];
  const text = contentToText(choice?.message?.content);

  return {
    provider: config.provider,
    model: response.model ?? config.model,
    text,
    finishReason: choice?.finish_reason,
    usage: mapUsage(
      response.usage?.prompt_tokens,
      response.usage?.completion_tokens,
      response.usage?.total_tokens
    )
  };
};

const generateOllama = async (
  config: ClientConfig,
  fetchImpl: typeof fetch,
  prompt: LlmPrompt
): Promise<LlmResponse> => {
  const url = `${trimTrailingSlash(config.baseUrl)}/api/chat`;
  const response = await requestJson<OllamaChatResponse>(
    fetchImpl,
    config.provider,
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.model,
        messages: prompt.messages,
        stream: false,
        options: {
          temperature: prompt.temperature,
          num_predict: prompt.maxTokens,
          top_p: prompt.topP,
          stop: prompt.stop
        }
      })
    },
    config.request.timeoutMs
  );

  return {
    provider: config.provider,
    model: response.model ?? config.model,
    text: response.message?.content ?? '',
    finishReason: response.done_reason,
    usage: mapUsage(response.prompt_eval_count, response.eval_count)
  };
};

const requestJson = async <T>(
  fetchImpl: typeof fetch,
  provider: LlmProvider,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<T> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    const bodyText = await response.text();
    const parsed = bodyText.length > 0 ? (safeJsonParse(bodyText) as T | undefined) : undefined;

    if (!response.ok) {
      throw new LlmClientError(
        provider,
        `LLM request failed with status ${response.status}${bodyText ? `: ${bodyText}` : ''}`,
        {
          statusCode: response.status,
          retryable: isRetryableStatus(response.status)
        }
      );
    }

    if (parsed === undefined) {
      throw new LlmClientError(provider, 'LLM response body is empty', { retryable: false });
    }

    return parsed;
  } catch (error) {
    if (error instanceof LlmClientError) {
      throw error;
    }

    if (isAbortError(error)) {
      throw new LlmClientError(provider, `LLM request timed out after ${timeoutMs}ms`, {
        retryable: true,
        cause: error
      });
    }

    throw new LlmClientError(provider, 'LLM request failed due to network error', {
      retryable: true,
      cause: error
    });
  } finally {
    clearTimeout(timeout);
  }
};

const buildClientConfig = (env: NodeJS.ProcessEnv): ClientConfig => {
  const provider = parseProvider(env.LLM_PROVIDER);
  const retry: RetryConfig = {
    maxRetries: parseNonNegativeInt(env.LLM_MAX_RETRIES, DEFAULT_MAX_RETRIES),
    initialBackoffMs: parsePositiveInt(env.LLM_INITIAL_BACKOFF_MS, DEFAULT_INITIAL_BACKOFF_MS),
    maxBackoffMs: parsePositiveInt(env.LLM_MAX_BACKOFF_MS, DEFAULT_MAX_BACKOFF_MS)
  };

  const request: RequestConfig = {
    timeoutMs: parsePositiveInt(env.LLM_TIMEOUT_MS, DEFAULT_TIMEOUT_MS)
  };

  if (provider === 'openai') {
    if (!env.OPENAI_API_KEY) {
      throw new LlmClientError(provider, 'OPENAI_API_KEY is required when LLM_PROVIDER=openai', {
        retryable: false
      });
    }

    return {
      provider,
      model: env.OPENAI_MODEL ?? DEFAULT_OPENAI_MODEL,
      baseUrl: env.OPENAI_BASE_URL ?? DEFAULT_OPENAI_BASE_URL,
      apiKey: env.OPENAI_API_KEY,
      retry,
      request
    };
  }

  if (provider === 'ollama') {
    return {
      provider,
      model: env.OLLAMA_MODEL ?? DEFAULT_OLLAMA_MODEL,
      baseUrl: env.OLLAMA_BASE_URL ?? DEFAULT_OLLAMA_BASE_URL,
      apiKey: undefined,
      retry,
      request
    };
  }

  return {
    provider,
    model: env.VLLM_MODEL ?? env.OPENAI_MODEL ?? DEFAULT_VLLM_MODEL,
    baseUrl: env.VLLM_BASE_URL ?? DEFAULT_VLLM_BASE_URL,
    apiKey: env.VLLM_API_KEY,
    retry,
    request
  };
};

const parseProvider = (value: string | undefined): LlmProvider => {
  if (value === undefined || value === '') {
    return 'openai';
  }

  if (value === 'openai' || value === 'ollama' || value === 'vllm') {
    return value;
  }

  throw new LlmClientError('openai', `Unsupported LLM_PROVIDER value: ${value}`, {
    retryable: false
  });
};

const parsePositiveInt = (value: string | undefined, fallback: number): number => {
  if (value === undefined || value === '') {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
};

const parseNonNegativeInt = (value: string | undefined, fallback: number): number => {
  if (value === undefined || value === '') {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }

  return parsed;
};

const mapUsage = (
  promptTokens: number | undefined,
  completionTokens: number | undefined,
  totalTokens?: number
): LlmUsage => {
  const prompt = promptTokens ?? 0;
  const completion = completionTokens ?? 0;
  return {
    promptTokens: prompt,
    completionTokens: completion,
    totalTokens: totalTokens ?? prompt + completion
  };
};

const trimTrailingSlash = (value: string): string => value.replace(/\/+$/, '');

const contentToText = (content: string | Array<{ type: string; text?: string }> | undefined): string => {
  if (typeof content === 'string') {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => (part.type === 'text' ? (part.text ?? '') : ''))
      .join('')
      .trim();
  }

  return '';
};

const safeJsonParse = (value: string): unknown => {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
};

const isRetryableStatus = (statusCode: number): boolean =>
  statusCode === 408 || statusCode === 429 || statusCode >= 500;

const normalizeError = (error: unknown, provider: LlmProvider): LlmClientError => {
  if (error instanceof LlmClientError) {
    return error;
  }

  return new LlmClientError(provider, 'Unexpected LLM client error', {
    retryable: false,
    cause: error
  });
};

const isAbortError = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');

const sleep = (delayMs: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });

