// @vitest-environment jsdom
// This E2E test requires infrastructure (Kafka/Redis/PG) to be running.
// Skipped in unit-test mode. Use the simulation script for full-stack E2E.
import { describe, it } from 'vitest';

describe.skip('webhook -> comments -> analytics -> dashboard e2e', () => {
  it('requires running infrastructure', () => {});
});
