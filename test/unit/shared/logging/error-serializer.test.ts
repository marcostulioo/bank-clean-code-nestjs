import { stdSerializers } from 'pino';
import { describe, expect, it } from 'vitest';
import { serializeError } from '../../../../src/shared/logging/error-serializer.js';

type Serialized = Record<string, unknown>;

describe('serializeError', () => {
  it('keeps type, message, stack and code', () => {
    const error = Object.assign(new TypeError('bad input'), { code: 'ERR_BAD' });
    const out = serializeError(error);

    expect(out).toMatchObject({ type: 'TypeError', message: 'bad input', code: 'ERR_BAD' });
    expect(out['stack']).toEqual(expect.stringContaining('bad input'));
  });

  it('drops every other property, such as an HTTP client request config', () => {
    const error = Object.assign(new Error('Request failed with status code 401'), {
      code: 'ERR_BAD_REQUEST',
      config: { headers: { Authorization: 'Bearer eyJ-secret-token' }, url: 'https://api.test' },
      request: { _header: 'Authorization: Bearer eyJ-secret-token' },
      response: { data: { apiKey: 'sk-live-secret' } },
    });

    const serialized = JSON.stringify(serializeError(error));

    expect(serialized).toContain('Request failed with status code 401');
    expect(serialized).not.toContain('eyJ-secret-token');
    expect(serialized).not.toContain('sk-live-secret');
    expect(serialized).not.toContain('config');
  });

  it('masks the password of a connection URL in message and stack', () => {
    const error = new Error('connect failed: postgresql://app:s3cr3t-pw@db.internal:5432/bank');
    const serialized = JSON.stringify(serializeError(error));

    expect(serialized).not.toContain('s3cr3t-pw');
    expect(serialized).toContain('postgresql://app:***@db.internal:5432/bank');
  });

  it('masks a password that holds a slash or an at sign', () => {
    const serialized = JSON.stringify(
      serializeError(new Error('bad url mysql://root:p/a@ss@10.0.0.1/db end')),
    );
    expect(serialized).not.toContain('p/a@ss');
    expect(serialized).toContain('mysql://root:***@10.0.0.1/db');
  });

  it('leaves a URL without a password untouched', () => {
    const out = serializeError(new Error('GET https://api.example.com/v1/items?page=2 failed'));
    expect(out['message']).toBe('GET https://api.example.com/v1/items?page=2 failed');
  });

  it('serializes the cause chain with the same allow-list', () => {
    const root = Object.assign(new Error('read ECONNRESET postgres://u:rootpw@h/d'), {
      code: 'ECONNRESET',
      secret: 'root-secret-field',
    });
    const error = new Error('query failed', { cause: new Error('driver failed', { cause: root }) });

    const out = serializeError(error);
    const serialized = JSON.stringify(out);

    expect(out['cause']).toMatchObject({ message: 'driver failed' });
    expect(serialized).toContain('ECONNRESET');
    expect(serialized).not.toContain('rootpw');
    expect(serialized).not.toContain('root-secret-field');
  });

  it('stops following causes at a small depth', () => {
    let error = new Error('level-9');
    for (let level = 8; level >= 0; level -= 1) {
      error = new Error(`level-${String(level)}`, { cause: error });
    }
    const serialized = JSON.stringify(serializeError(error));

    expect(serialized).toContain('level-0');
    expect(serialized).not.toContain('level-9');
  });

  it('survives a cause that points back at the error', () => {
    const error = new Error('loop');
    error.cause = error;
    expect(() => JSON.stringify(serializeError(error))).not.toThrow();
  });

  it('serializes a non-Error cause as masked text and ignores other values', () => {
    const withString = serializeError(
      new Error('x', { cause: 'failed at postgres://u:pw123@h/d' }),
    );
    expect(JSON.stringify(withString)).not.toContain('pw123');

    const out: Serialized = serializeError(new Error('x', { cause: { token: 'abc' } }));
    expect(JSON.stringify(out)).not.toContain('abc');
  });

  it('passes a value that is not an error through as masked text', () => {
    expect(serializeError('plain postgres://u:pw@h/d')).toEqual({
      type: 'string',
      message: 'plain postgres://u:***@h/d',
    });
  });

  // pino runs its own serializer first and passes that result on: the shape that reaches the log.
  it('holds the same guarantees behind the pino error serializer', () => {
    const serialize = stdSerializers.wrapErrorSerializer(serializeError);
    const error = Object.assign(new Error('call failed: postgresql://u:pino-pw@h/d'), {
      code: 'ERR_CALL',
      config: { headers: { Authorization: 'Bearer eyJ-pino-token' } },
    });

    const out = serialize(error);
    const serialized = JSON.stringify(out);

    expect(out).toMatchObject({ type: 'Error', code: 'ERR_CALL' });
    expect(serialized).toContain('postgresql://u:***@h/d');
    expect(serialized).not.toContain('pino-pw');
    expect(serialized).not.toContain('eyJ-pino-token');
  });
});
