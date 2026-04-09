import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { validateGithubWebhookSignature } from './github.js';

describe('validateGithubWebhookSignature', () => {
  const secret = 'test-secret';
  const payload = Buffer.from(JSON.stringify({ hello: 'world' }));

  it('accepts a valid sha256 signature', () => {
    const signature = `sha256=${createHmac('sha256', secret).update(payload).digest('hex')}`;
    expect(validateGithubWebhookSignature(signature, payload, secret)).toBe(true);
  });

  it('rejects signatures with invalid prefix', () => {
    const signature = `sha1=${createHmac('sha256', secret).update(payload).digest('hex')}`;
    expect(validateGithubWebhookSignature(signature, payload, secret)).toBe(false);
  });

  it('rejects signatures with mismatched digest', () => {
    const signature = `sha256=${createHmac('sha256', 'different-secret').update(payload).digest('hex')}`;
    expect(validateGithubWebhookSignature(signature, payload, secret)).toBe(false);
  });
});
