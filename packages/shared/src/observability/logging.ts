import { context, propagation, trace } from '@opentelemetry/api';
import pino, { type Logger, type LoggerOptions } from 'pino';

const CORRELATION_BAGGAGE_KEY = 'prismai.correlation_id';

const normalizeLevel = (value: string | undefined): string => {
  const normalized = value?.trim();
  return normalized && normalized.length > 0 ? normalized : 'info';
};

export const createLoggerOptions = (
  serviceName: string,
  level: string | undefined = process.env.LOG_LEVEL
): LoggerOptions => ({
  level: normalizeLevel(level),
  base: { service: serviceName },
  messageKey: 'message',
  formatters: {
    level: (label) => ({ level: label })
  },
  timestamp: pino.stdTimeFunctions.isoTime
});

export const createServiceLogger = (
  serviceName: string,
  level: string | undefined = process.env.LOG_LEVEL
): Logger => pino(createLoggerOptions(serviceName, level));

export const getActiveLogContext = (): {
  correlationId?: string;
  traceId?: string;
  spanId?: string;
} => {
  const activeContext = context.active();
  const spanContext = trace.getSpanContext(activeContext);
  const baggage = propagation.getBaggage(activeContext);
  const correlationId = baggage?.getEntry(CORRELATION_BAGGAGE_KEY)?.value;

  return {
    ...(correlationId ? { correlationId } : {}),
    ...(spanContext ? { traceId: spanContext.traceId, spanId: spanContext.spanId } : {})
  };
};
