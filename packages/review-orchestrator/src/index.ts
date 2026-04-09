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
export * from './agents/index.js';
export * from './graph/index.js';

export const loadReviewOrchestratorEnv = () => getEnv();

export const startReviewOrchestratorMetrics = async () =>
  createStandaloneMetricsServer({
    serviceName: 'review_orchestrator',
    port: loadReviewOrchestratorEnv().REVIEW_ORCHESTRATOR_METRICS_PORT
  });

const isDirectExecution =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const logger = createServiceLogger('review_orchestrator');
  const start = async () => {
    await initTracing({ serviceName: 'review-orchestrator' });
    const metricsServer = await startReviewOrchestratorMetrics();
    const shutdownController = createGracefulShutdownController({
      serviceName: 'review-orchestrator',
      onShutdown: async () => {
        const results = await Promise.allSettled([metricsServer.close(), shutdownTracing()]);
        for (const result of results) {
          if (result.status === 'rejected') {
            logger.error({ ...getActiveLogContext(), err: result.reason }, 'Shutdown step failed');
          }
        }
      }
    });
    shutdownController.bindSignals();
  };

  start().catch((error: unknown) => {
    logger.error({ ...getActiveLogContext(), err: error }, 'Review orchestrator failed');
    process.exitCode = 1;
  });
}

