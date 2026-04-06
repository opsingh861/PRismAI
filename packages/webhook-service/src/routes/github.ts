import { createHmac, timingSafeEqual } from 'node:crypto';

import { SpanStatusCode, trace } from '@opentelemetry/api';
import type { WebhookEvent } from '@prismai/shared';
import { type FastifyPluginAsync, type FastifyRequest } from 'fastify';

import { type GithubDeliveryDeduper } from '../idempotency/github-delivery-deduper.js';
import { normalizeGitHubWebhookEvent } from '../normalization/github-normalizer.js';

interface WebhookPublishResult {
  topic: string;
  analyticsEventType: 'pr_created' | 'pr_updated';
}

interface WebhookPublisher {
  publish(event: WebhookEvent): Promise<WebhookPublishResult | null>;
}

interface GithubWebhookRouteOptions {
  webhookSecret: string;
  deliveryDeduper: GithubDeliveryDeduper;
  webhookPublisher: WebhookPublisher;
}

interface GitHubWebhookHeaders {
  'x-github-event'?: string;
  'x-github-delivery'?: string;
  'x-hub-signature-256'?: string;
}

export const validateGithubWebhookSignature = (
  signature: string,
  body: Buffer,
  secret: string
): boolean => {
  if (!signature.startsWith('sha256=')) {
    return false;
  }

  const expectedSignature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
  const expectedBuffer = Buffer.from(expectedSignature);
  const signatureBuffer = Buffer.from(signature);

  if (expectedBuffer.length !== signatureBuffer.length) {
    return false;
  }

  return timingSafeEqual(expectedBuffer, signatureBuffer);
};

const parseJsonBody = (body: Buffer): unknown => {
  const raw = body.toString('utf8');
  if (raw.length === 0) {
    throw new Error('Request body is empty.');
  }

  return JSON.parse(raw) as unknown;
};

export const githubWebhookRoute: FastifyPluginAsync<GithubWebhookRouteOptions> = async (
  app,
  options
) => {
  const tracer = trace.getTracer('webhook-service');

  app.post(
    '/webhooks/github',
    async (request: FastifyRequest<{ Headers: GitHubWebhookHeaders; Body: Buffer }>, reply) => {
      const eventName = request.headers['x-github-event'];
      const deliveryId = request.headers['x-github-delivery'];
      const signature = request.headers['x-hub-signature-256'];
      const payloadBuffer = request.body;

      if (eventName === undefined || deliveryId === undefined || signature === undefined) {
        return reply.code(400).send({
          error:
            "Missing required GitHub webhook headers: x-github-event, x-github-delivery, x-hub-signature-256."
        });
      }

      if (!validateGithubWebhookSignature(signature, payloadBuffer, options.webhookSecret)) {
        return reply.code(401).send({ error: 'Invalid GitHub webhook signature.' });
      }

      let payload: unknown;
      try {
        payload = parseJsonBody(payloadBuffer);
      } catch {
        return reply.code(400).send({ error: 'Invalid JSON payload.' });
      }

      try {
        const normalized = normalizeGitHubWebhookEvent(
          eventName,
          payload,
          deliveryId,
          new Date().toISOString()
        );

        let deduplicationResult: 'new' | 'duplicate';
        try {
          deduplicationResult = await options.deliveryDeduper.markDeliveryProcessed(deliveryId);
        } catch {
          return reply.code(503).send({
            error: 'Unable to perform webhook idempotency check.'
          });
        }

        if (deduplicationResult === 'duplicate') {
          return reply.code(200).send({
            status: 'duplicate',
            deliveryId,
            message: `Duplicate delivery '${deliveryId}' already processed within 24h.`
          });
        }

        let publishResult: WebhookPublishResult | null;
        try {
          publishResult = await tracer.startActiveSpan('webhook.publish', async (span) => {
            span.setAttribute('webhook.delivery_id', deliveryId);
            span.setAttribute('webhook.event_type', normalized.eventType);
            span.setAttribute('webhook.action', normalized.action);
            span.setAttribute('webhook.repository_id', normalized.repository.id);
            span.setAttribute('webhook.repository_full_name', normalized.repository.fullName);

            try {
              const result = await options.webhookPublisher.publish(normalized);
              span.setAttribute('webhook.published', result !== null);
              if (result) {
                span.setAttribute('messaging.destination', result.topic);
                span.setAttribute('analytics.event_type', result.analyticsEventType);
              }
              span.setStatus({ code: SpanStatusCode.OK });
              return result;
            } catch (error) {
              span.setStatus({
                code: SpanStatusCode.ERROR,
                message: error instanceof Error ? error.message : String(error)
              });
              throw error;
            } finally {
              span.end();
            }
          });
        } catch {
          return reply.code(503).send({
            error: 'Unable to publish webhook event.'
          });
        }

        return reply.code(202).send({
          status: 'accepted',
          deliveryId,
          eventType: normalized.eventType,
          action: normalized.action,
          publishedTopic: publishResult?.topic ?? null
        });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Unable to normalize webhook event.';
        const statusCode = message.startsWith('Unsupported GitHub event') ? 400 : 422;
        return reply.code(statusCode).send({ error: message });
      }
    }
  );
};
