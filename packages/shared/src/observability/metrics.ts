import { createServer, type IncomingMessage } from 'node:http';
import {
  Registry,
  collectDefaultMetrics
} from 'prom-client';

const METRICS_PATH = '/metrics';
const HEALTH_PATH = '/health';

export interface ServiceMetrics {
  readonly registry: Registry;
  getMetricsPayload: () => Promise<{ contentType: string; body: string }>;
}

export interface StandaloneMetricsServerOptions {
  serviceName: string;
  port: number;
  host?: string;
}

export interface StandaloneMetricsServer {
  readonly metrics: ServiceMetrics;
  close: () => Promise<void>;
}

const normalizeMetricPrefix = (serviceName: string): string =>
  `${serviceName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_`;

const isMetricsRequest = (request: IncomingMessage): boolean =>
  request.method === 'GET' &&
  (request.url === METRICS_PATH || request.url?.startsWith(`${METRICS_PATH}?`) === true);

const isHealthRequest = (request: IncomingMessage): boolean =>
  request.method === 'GET' &&
  (request.url === HEALTH_PATH || request.url?.startsWith(`${HEALTH_PATH}?`) === true);

export const createServiceMetrics = (serviceName: string): ServiceMetrics => {
  const registry = new Registry();
  registry.setDefaultLabels({ service: serviceName });
  collectDefaultMetrics({
    register: registry,
    prefix: normalizeMetricPrefix(serviceName)
  });

  return {
    registry,
    getMetricsPayload: async () => ({
      contentType: registry.contentType,
      body: await registry.metrics()
    })
  };
};

export const createStandaloneMetricsServer = async (
  options: StandaloneMetricsServerOptions
): Promise<StandaloneMetricsServer> => {
  const metrics = createServiceMetrics(options.serviceName);

  const server = createServer((request, response) => {
    if (isHealthRequest(request)) {
      response.statusCode = 200;
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      response.end(JSON.stringify({ ok: true }));
      return;
    }

    if (!isMetricsRequest(request)) {
      response.statusCode = 404;
      response.end('Not Found');
      return;
    }

    void metrics
      .getMetricsPayload()
      .then(({ contentType, body }) => {
        response.statusCode = 200;
        response.setHeader('Content-Type', contentType);
        response.end(body);
      })
      .catch((error: unknown) => {
        response.statusCode = 500;
        response.setHeader('Content-Type', 'text/plain; charset=utf-8');
        response.end(error instanceof Error ? error.message : String(error));
      });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host ?? '0.0.0.0', () => {
      server.off('error', reject);
      resolve();
    });
  });

  return {
    metrics,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      })
  };
};
