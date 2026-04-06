import {
  context,
  propagation,
  trace,
  type Context,
  type TextMapGetter,
  type TextMapSetter
} from '@opentelemetry/api';
import type { IHeaders } from 'kafkajs';
import { randomUUID } from 'node:crypto';

export const CORRELATION_ID_HEADER = 'x-correlation-id';
const CORRELATION_BAGGAGE_KEY = 'prismai.correlation_id';

const headerGetter: TextMapGetter<IHeaders> = {
  keys(carrier) {
    return Object.keys(carrier);
  },
  get(carrier, key) {
    const value = carrier[key];
    if (typeof value === 'string') {
      return value;
    }

    if (Buffer.isBuffer(value)) {
      return value.toString('utf8');
    }

    if (Array.isArray(value)) {
      return value.map((entry) => (Buffer.isBuffer(entry) ? entry.toString('utf8') : entry));
    }

    return undefined;
  }
};

const headerSetter: TextMapSetter<IHeaders> = {
  set(carrier, key, value) {
    carrier[key] = value;
  }
};

export const headerToString = (headerValue: IHeaders[string] | undefined): string | null => {
  if (!headerValue) {
    return null;
  }

  if (typeof headerValue === 'string') {
    return headerValue;
  }

  if (Buffer.isBuffer(headerValue)) {
    return headerValue.toString('utf8');
  }

  if (Array.isArray(headerValue)) {
    const first = headerValue[0];
    if (typeof first === 'string') {
      return first;
    }
    if (Buffer.isBuffer(first)) {
      return first.toString('utf8');
    }
  }

  return null;
};

export const getCorrelationIdFromHeaders = (headers?: IHeaders): string | null =>
  headerToString(headers?.[CORRELATION_ID_HEADER]);

const getCorrelationIdFromContext = (): string | null =>
  propagation.getBaggage(context.active())?.getEntry(CORRELATION_BAGGAGE_KEY)?.value ?? null;

const setCorrelationIdOnContext = (baseContext: Context, correlationId: string): Context => {
  const currentBaggage = propagation.getBaggage(baseContext);
  const baggage = currentBaggage
    ? currentBaggage.setEntry(CORRELATION_BAGGAGE_KEY, { value: correlationId })
    : propagation.createBaggage({
        [CORRELATION_BAGGAGE_KEY]: {
          value: correlationId
        }
      });
  return propagation.setBaggage(baseContext, baggage);
};

export const extractMessageContext = (headers?: IHeaders): Context => {
  const extractedContext = propagation.extract(context.active(), headers ?? {}, headerGetter);
  const correlationId = getCorrelationIdFromHeaders(headers);

  if (!correlationId) {
    return extractedContext;
  }

  return setCorrelationIdOnContext(extractedContext, correlationId);
};

export const injectMessageHeaders = (headers?: IHeaders): IHeaders => {
  const output: IHeaders = { ...(headers ?? {}) };
  const existingCorrelationId = getCorrelationIdFromHeaders(output);
  const spanContext = trace.getSpanContext(context.active());
  const resolvedCorrelationId =
    existingCorrelationId ?? getCorrelationIdFromContext() ?? spanContext?.traceId ?? randomUUID();

  output[CORRELATION_ID_HEADER] = resolvedCorrelationId;
  const contextWithCorrelation = setCorrelationIdOnContext(context.active(), resolvedCorrelationId);
  propagation.inject(contextWithCorrelation, output, headerSetter);
  return output;
};
