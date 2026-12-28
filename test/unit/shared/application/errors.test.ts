import { describe, expect, it } from 'vitest';
import { IdempotencyKeyReusedError } from '../../../../src/shared/application/idempotency.js';
import { TemporarilyUnavailableError } from '../../../../src/shared/application/unit-of-work.js';

describe('shared application errors', () => {
  it('names a reused idempotency key as a rule violation', () => {
    expect(new IdempotencyKeyReusedError()).toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
      kind: 'rule_violation',
      message: 'This idempotency key was already used for a different request',
    });
  });

  it('keeps what the work waited for as the cause', () => {
    const cause = new Error('lock timeout');
    const error = new TemporarilyUnavailableError(cause);

    expect(error.name).toBe('TemporarilyUnavailableError');
    expect(error.message).toBe('Gave up waiting for the database');
    expect(error.cause).toBe(cause);
  });
});
