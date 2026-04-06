import { CORRELATION_ID_HEADER, TypedProducer } from '@prismai/event-bus';
import {
  createLoggerOptions,
  createServiceLogger,
  createGracefulShutdownController,
  createServiceMetrics,
  getActiveLogContext,
  getEnv,
  initTracing,
  shutdownTracing,
  type WebhookEvent
} from '@prismai/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { Kafka } from 'kafkajs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createRedisGithubDeliveryDeduper } from './idempotency/github-delivery-deduper.js';
import { githubWebhookRoute } from './routes/github.js';

export const loadWebhookServiceEnv = () => getEnv();

type AnalyticsPayload = Record<string, string | number | boolean | null>;

type WebhookProducerTopics = Record<string, WebhookEvent | AnalyticsPayload>;

interface PublishResult {
  topic: string;
  analyticsEventType: 'pr_created' | 'pr_updated';
}

interface WebhookKafkaPublisher {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  publish(event: WebhookEvent): Promise<PublishResult | null>;
}

const createWebhookKafkaPublisher = (): WebhookKafkaPublisher => {
  const env = loadWebhookServiceEnv();
  const logger = createServiceLogger('webhook_service', env.LOG_LEVEL);
  const kafka = new Kafka({
    clientId: `${env.KAFKA_CLIENT_ID}-webhook-service`,
    brokers: env.KAFKA_BROKERS.split(',').map((broker) => broker.trim())
  });
  const producer = new TypedProducer<WebhookProducerTopics>(kafka.producer());

  return {
    connect: () => producer.connect(),
    disconnect: () => producer.disconnect(),
    publish: async (event: WebhookEvent): Promise<PublishResult | null> => {
      if (event.eventType !== 'pull_request') {
        return null;
      }

      const isCreatedAction = event.action === 'opened';
      const topic = isCreatedAction ? env.KAFKA_TOPIC_PR_CREATED : env.KAFKA_TOPIC_PR_UPDATED;
      const analyticsEventType = isCreatedAction ? 'pr_created' : 'pr_updated';
      const messageKey = `${event.repository.id}:${event.pullRequest.number}`;

      await producer.send({
        topic,
        key: messageKey,
        message: event,
        headers: {
          [CORRELATION_ID_HEADER]: event.eventId
        }
      });

      const analyticsEvent: AnalyticsPayload = {
        event_time: event.receivedAt,
        event_id: `${event.eventId}:published`,
        repo_id: event.repository.id,
        repo_owner: event.repository.owner,
        repo_name: event.repository.name,
        pr_number: event.pullRequest.number,
        event_type: analyticsEventType,
        operation: 'webhook_accepted_published',
        webhook_action: event.action,
        kafka_topic: topic
      };

      await producer.send({
        topic: env.KAFKA_TOPIC_ANALYTICS_EVENTS,
        key: messageKey,
        message: analyticsEvent,
        headers: {
          [CORRELATION_ID_HEADER]: event.eventId
        }
      });

      logger.info({ ...getActiveLogContext(), eventId: event.eventId, topic }, 'Published webhook event');
      return { topic, analyticsEventType };
    }
  };
};

export const createWebhookService = async (): Promise<FastifyInstance> => {
  const env = loadWebhookServiceEnv();
  const metrics = createServiceMetrics('webhook_service');
  const app = Fastify({
    logger: createLoggerOptions('webhook_service', env.LOG_LEVEL)
  });
  const deliveryDeduper = await createRedisGithubDeliveryDeduper(env.REDIS_URL);
  const webhookPublisher = createWebhookKafkaPublisher();
  await webhookPublisher.connect();

  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body);
  });

  app.addHook('onClose', async () => {
    await Promise.all([deliveryDeduper.close(), webhookPublisher.disconnect()]);
  });

  await app.register(githubWebhookRoute, {
    webhookSecret: env.GITHUB_WEBHOOK_SECRET,
    deliveryDeduper,
    webhookPublisher
  });

  app.get('/health', async () => ({ ok: true }));
  app.get('/metrics', async (_request, reply) => {
    const payload = await metrics.getMetricsPayload();
    return reply.header('Content-Type', payload.contentType).send(payload.body);
  });

  return app;
};

export const startWebhookService = async (): Promise<void> => {
  const env = loadWebhookServiceEnv();
  const logger = createServiceLogger('webhook_service', env.LOG_LEVEL);
  const app = await createWebhookService();
  await app.listen({ port: env.WEBHOOK_SERVICE_PORT, host: '0.0.0.0' });
  logger.info({ ...getActiveLogContext(), port: env.WEBHOOK_SERVICE_PORT }, 'Webhook service listening');
};

const isDirectExecution =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const logger = createServiceLogger('webhook_service');
  const start = async () => {
    await initTracing({ serviceName: 'webhook-service' });
    const env = loadWebhookServiceEnv();
    const app = await createWebhookService();
    const shutdownController = createGracefulShutdownController({
      serviceName: 'webhook-service',
      onShutdown: async () => {
        const results = await Promise.allSettled([app.close(), shutdownTracing()]);
        for (const result of results) {
          if (result.status === 'rejected') {
            logger.error({ ...getActiveLogContext(), err: result.reason }, 'Shutdown step failed');
          }
        }
      }
    });
    shutdownController.bindSignals();

    try {
      await app.listen({ port: env.WEBHOOK_SERVICE_PORT, host: '0.0.0.0' });
    } catch (error) {
      await shutdownController.shutdown();
      throw error;
    }
  };

  start().catch((error: unknown) => {
    logger.error({ ...getActiveLogContext(), err: error }, 'Webhook service failed');
    process.exitCode = 1;
  });
}

