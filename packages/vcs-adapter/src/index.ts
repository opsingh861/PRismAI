import {
  createGracefulShutdownController,
  createServiceLogger,
  createStandaloneMetricsServer,
  getActiveLogContext,
  getEnv,
  initTracing,
  shutdownTracing
} from '@prismai/shared';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export * from './vcs-adapter.js';
export * from './adapters/github.js';
export * from './service.js';

export const loadVcsAdapterEnv = () => getEnv();

export const startVcsAdapterMetrics = async () =>
  createStandaloneMetricsServer({
    serviceName: 'vcs_adapter',
    port: loadVcsAdapterEnv().VCS_ADAPTER_METRICS_PORT
  });

const isDirectExecution =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const logger = createServiceLogger('vcs_adapter');
  const start = async () => {
    await initTracing({ serviceName: 'vcs-adapter' });
    const metricsServer = await startVcsAdapterMetrics();
    const { createVcsAdapterService } = await import('./service.js');
    const service = createVcsAdapterService();
    const shutdownController = createGracefulShutdownController({
      serviceName: 'vcs-adapter',
      onShutdown: async () => {
        const results = await Promise.allSettled([
          service.stop(),
          metricsServer.close(),
          shutdownTracing()
        ]);
        for (const result of results) {
          if (result.status === 'rejected') {
            logger.error({ ...getActiveLogContext(), err: result.reason }, 'Shutdown step failed');
          }
        }
      }
    });
    shutdownController.bindSignals();

    try {
      await service.start();
    } catch (error) {
      await shutdownController.shutdown();
      throw error;
    }
  };

  start().catch((error: unknown) => {
    logger.error({ ...getActiveLogContext(), err: error }, 'VCS adapter failed');
    process.exitCode = 1;
  });
}

