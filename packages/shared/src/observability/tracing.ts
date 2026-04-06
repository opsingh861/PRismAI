import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { Resource } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { SemanticResourceAttributes } from '@opentelemetry/semantic-conventions';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';

export interface TracingInitOptions {
  enabled?: boolean;
  serviceName?: string;
  exporterEndpoint?: string;
}

let tracingSdk: NodeSDK | null = null;
let tracingEnabled = false;

const parseBoolean = (value: string | undefined, defaultValue: boolean): boolean => {
  if (value === undefined) {
    return defaultValue;
  }

  const normalized = value.trim().toLowerCase();

  if (['1', 'true', 'yes', 'on'].includes(normalized)) {
    return true;
  }

  if (['0', 'false', 'no', 'off'].includes(normalized)) {
    return false;
  }

  return defaultValue;
};

const normalizeExporterEndpoint = (endpoint: string): string => {
  const trimmedEndpoint = endpoint.trim().replace(/\/+$/, '');
  return trimmedEndpoint.endsWith('/v1/traces')
    ? trimmedEndpoint
    : `${trimmedEndpoint}/v1/traces`;
};

export const initTracing = async (options: TracingInitOptions = {}): Promise<boolean> => {
  if (tracingSdk !== null) {
    return tracingEnabled;
  }

  const enabled = options.enabled ?? parseBoolean(process.env.OTEL_ENABLED, true);
  tracingEnabled = enabled;

  if (!enabled) {
    return false;
  }

  const serviceName =
    options.serviceName?.trim() || process.env.OTEL_SERVICE_NAME?.trim() || 'prismai-service';
  const endpoint = options.exporterEndpoint?.trim() || process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();

  const traceExporter =
    endpoint && endpoint.length > 0
      ? new OTLPTraceExporter({ url: normalizeExporterEndpoint(endpoint) })
      : new OTLPTraceExporter();

  tracingSdk = new NodeSDK({
    resource: new Resource({
      [SemanticResourceAttributes.SERVICE_NAME]: serviceName
    }),
    traceExporter,
    instrumentations: [
      getNodeAutoInstrumentations({
        '@opentelemetry/instrumentation-http': { enabled: true },
        '@opentelemetry/instrumentation-kafkajs': { enabled: true },
        '@opentelemetry/instrumentation-ioredis': { enabled: true },
        '@opentelemetry/instrumentation-pg': { enabled: true }
      })
    ]
  });

  try {
    await tracingSdk.start();
  } catch (error) {
    tracingSdk = null;
    tracingEnabled = false;
    throw error;
  }

  return true;
};

export const shutdownTracing = async (): Promise<void> => {
  if (tracingSdk === null) {
    return;
  }

  await tracingSdk.shutdown();
  tracingSdk = null;
  tracingEnabled = false;
};

