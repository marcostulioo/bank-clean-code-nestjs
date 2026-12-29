import { describe, expect, it } from 'vitest';
import { Writable } from 'node:stream';
import pino from 'pino';
import {
  maskCredentials,
  maskLogArguments,
  serializeError,
} from '../../../../src/shared/logging/error-serializer.js';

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
    const serialize = pino.stdSerializers.wrapErrorSerializer(serializeError);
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

describe('maskCredentials', () => {
  it.each([
    ['unencoded @ in the password', 'postgresql://app:LEAK@LEAK@db/x'],
    ['colon in the password', 'postgresql://app:LEAK:LEAK@db/x'],
    ['slash in the password', 'postgresql://app:LEAK/LEAK@db/x'],
    ['hash and question mark in the password', 'postgresql://app:LEAK#LEAK?LEAK@db/x'],
    ['unencoded @ in the username', 'postgresql://me@corp.com:LEAK@db/x'],
    ['no username', 'postgresql://:LEAK@db/x'],
    ['password in the query', 'postgresql://db/x?user=app&password=LEAK'],
    [
      'password in the query, user in the authority',
      'postgresql://app@db/x?password=LEAK&sslmode=require',
    ],
    ['sslpassword in the query', 'postgresql://db/x?sslpassword=LEAK'],
    ['key/value text', 'host=db user=app password=LEAK sslmode=require'],
    ['quoted key/value text', "host=db password='LEAK LEAK' port=5432"],
    ['token in a query', 'GET https://api.test/v1?access_token=LEAK&page=2'],
  ])('masks %s', (_name, text) => {
    expect(maskCredentials(`failed: ${text} (retrying)`)).not.toContain('LEAK');
  });

  it.each([
    [
      'an unencoded quote inside a query password',
      "postgresql://db/x?user=app&password=LE'AK&sslmode=require",
    ],
    ['an unclosed quote', "host=db password='LEAK LEAK"],
    ['spaces around the equals sign', 'host=db password = LEAK port=5432'],
    ['JSON', '{"user":"app","password":"LEAK","port":5432}'],
    ['JSON with a quote and a space inside', '{"password": "LE AK"}'],
    ['an unencoded slash in the username', 'postgresql://us/er:LEAK@db/x'],
    [
      'http credentials with an @ later in the path',
      'https://user:LEAK@registry.npmjs.org/@scope/pkg',
    ],
    [
      'http credentials with an @ later in the query',
      'https://user:LEAK@api.test/users?email=ana@x.com',
    ],
    [
      'a password of 3,000 characters',
      `postgresql://app:${'L'.repeat(1_500)}LEAK${'L'.repeat(1_500)}@db/x`,
    ],
    ['an object printed by Node', "{ user: 'app', password: 'LEAK', port: 5432 }"],
    ['an object with quoted keys', "{ 'password': 'LEAK' }"],
    [
      'a URL followed, far away in the same token, by another @',
      `{"url":"postgresql://app:LEAK@db/x","pad":"${'p'.repeat(5_000)}","email":"ana@x.com"}`,
    ],
    [
      'http credentials followed, far away in the same token, by another @',
      `{"url":"https://app:LEAK@api.test/x","pad":"${'p'.repeat(5_000)}","email":"ana@x.com"}`,
    ],
    ['a token with spaces around the equals sign', 'retry with token = LEAK now'],
    ['a prefixed token with spaces around the equals sign', 'access_token = LEAK'],
    ['a token called unexpected', 'Unexpected token = LEAK'],
    ['a token in an object printed by Node', "{ token: 'LEAK' }"],
    ['a camel case token in an object printed by Node', "{ id: 1, refreshToken: 'LEAK' }"],
    ['a token Node prints in double quotes', '{ accessToken: "LE\'AK LEAK" }'],
    ['a token Node prints in backticks', '{ token: `LEAK\'" LEAK` }'],
  ])('masks %s', (_name, text) => {
    expect(maskCredentials(`failed: ${text} (retrying)`)).not.toContain('LEAK');
  });

  it.each([
    'GET https://api.example.com/v1/items?page=2&email=ana@example.com failed',
    'see http://localhost:3000/health and mail ana@corp.example.com',
    'at /app/node_modules/@nestjs/core/router.js:12:3',
    'user ana@example.com tried to log in',
    'Unexpected token } in JSON at position 4',
    'https://example.com:8443/a/b@c',
    'Unexpected token = in JSON at position 4',
    'Unexpected token : in JSON',
  ])('keeps ordinary text intact: %s', (text) => {
    expect(maskCredentials(text)).toBe(text);
  });

  // The same number of characters, as 16 short texts and as one long text. Linear work costs the same
  // both ways; a regex that backtracks over the whole input costs about 16 times more on the long
  // one. CPU time, not a clock: a busy machine makes both sides wait, not work.
  it.each([
    ['one word', '', 'a'],
    ['words with dots', '', 'a.'],
    ['words with dots after an @', 'x@', 'a.'],
    ['schemes', '', 'x://:'],
    ['schemes after an @', 'x@', 'x://:'],
    ['spaces after a password', 'password', ' '],
    ['a database URL that never ends', 'postgresql://', 'a:'],
    ['http URLs', '', 'http://a:b/'],
    ['URLs with credentials', '', 'x://a:b@'],
    ['spaces after token =', 'token =', ' '],
    ['spaces after token:', 'token:', ' '],
  ])(
    'runs in linear time on %s',
    (_name, start, unit) => {
      const text = (length: number): string =>
        start + unit.repeat(length).slice(start.length, length);
      const short = Array.from({ length: 16 }, () => text(2_000));
      const long = [text(32_000)];
      const cpuTime = (inputs: string[]): number => {
        const before = process.cpuUsage();
        for (const input of inputs) maskCredentials(input);
        const { user, system } = process.cpuUsage(before);
        return user + system;
      };
      const runs = Array.from({ length: 5 }, () => [cpuTime(short), cpuTime(long)] as const);

      const ratio = Math.min(...runs.map(([, l]) => l)) / Math.min(...runs.map(([s]) => s));
      expect(ratio).toBeLessThan(5);
    },
    60_000, // Only a quadratic regex comes near it: long enough to report the ratio.
  );

  it('keeps the rest of the text readable', () => {
    expect(maskCredentials('x postgresql://app:LEAK@db:5432/bank?sslmode=require y')).toBe(
      'x postgresql://app:***@db:5432/bank?sslmode=require y',
    );
    expect(maskCredentials('host=db password=LEAK port=5432')).toBe(
      'host=db password=*** port=5432',
    );
  });
});

describe('error serializer behind pino', () => {
  it('does not replace an application error that has a raw property of its own', () => {
    const error = Object.assign(new Error('app error'), { raw: new Error('payload') });
    expect(serializeError(error)).toMatchObject({ message: 'app error' });
  });

  it('survives a raw that points back at itself', () => {
    const flattened = pino.stdSerializers.err(new Error('loop'));
    const raw = flattened.raw as Error & { raw?: unknown };
    raw.raw = raw;
    expect(() => JSON.stringify(serializeError(flattened))).not.toThrow();
    expect(serializeError(flattened)).toMatchObject({ message: 'loop' });
  });

  it('keeps the cause and its code that pino flattens before calling the serializer', () => {
    const serialize = pino.stdSerializers.wrapErrorSerializer(serializeError);
    const root = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), {
      code: 'ECONNREFUSED',
      secret: 'drop-me',
    });
    const out = serialize(new Error('Database unavailable', { cause: root }));

    expect(out).toMatchObject({ message: 'Database unavailable', cause: { code: 'ECONNREFUSED' } });
    expect(JSON.stringify(out)).not.toContain('drop-me');
  });
});

describe('maskLogArguments', () => {
  function logger(): { log: pino.Logger; lines: () => string[] } {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const log = pino(
      { hooks: { logMethod: maskLogArguments }, serializers: { err: serializeError } },
      sink,
    );
    return { log, lines: () => lines };
  }
  const URL_WITH_PASSWORD = 'postgresql://app:LEAK@db/x';

  it.each([
    [
      'a plain string',
      (log: pino.Logger) => {
        log.error(`failed ${URL_WITH_PASSWORD}`);
      },
    ],
    [
      'an Error',
      (log: pino.Logger) => {
        log.error(new Error(`failed ${URL_WITH_PASSWORD}`));
      },
    ],
    [
      'an object with err',
      (log: pino.Logger) => {
        log.error({ err: new Error(`failed ${URL_WITH_PASSWORD}`) });
      },
    ],
    [
      'an Error with an explicit message',
      (log: pino.Logger) => {
        log.error(new Error('x'), `failed ${URL_WITH_PASSWORD}`);
      },
    ],
  ])('masks credentials logged as %s', (_name, write) => {
    const { log, lines } = logger();
    write(log);
    expect(lines().join('')).not.toContain('LEAK');
    expect(lines().join('')).toContain('postgresql://app:***@db/x');
  });

  it('leaves an explicit msg field alone', () => {
    const { log, lines } = logger();
    log.error({ msg: 'kept', err: new Error('boom') });
    expect(JSON.parse(lines()[0] ?? '{}')).toMatchObject({ msg: 'kept' });
  });
});
