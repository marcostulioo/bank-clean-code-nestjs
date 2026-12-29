import { Body, Controller, Get, Module, Post } from '@nestjs/common';
import type { OpenAPIObject, OperationObject, SchemaObject } from '@nestjs/swagger';
import { get } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { AppConfig } from '../../src/shared/config/app-config.js';
import { DomainError, type ErrorKind } from '../../src/shared/domain/domain-error.js';
import { Public } from '../../src/shared/http/public.decorator.js';
import { AuthRateLimit } from '../../src/shared/http/rate-limit.module.js';
import { type TestApp, createTestApp } from '../support/create-test-app.js';

const PROBLEM_JSON = /^application\/problem\+json/;
const ORIGIN = 'https://app.example.com';

class ProbeConflict extends DomainError {
  readonly code = 'PROBE_CONFLICT';
  readonly kind: ErrorKind = 'conflict';
}

const echoSchema = z.object({ name: z.string().min(1) }).strict();

@Public()
@Controller('probe')
class ProbeController {
  @Get()
  ok(): { ok: true } {
    return { ok: true };
  }

  @Post('echo')
  echo(@Body({ schema: echoSchema }) body: z.infer<typeof echoSchema>): { name: string } {
    return { name: body.name };
  }

  @Get('conflict')
  conflict(): never {
    throw new ProbeConflict('Already there');
  }

  @Get('boom')
  boom(): never {
    throw new Error('connect ECONNREFUSED db.internal:5432');
  }

  @Get('leaky-client')
  leakyClient(): never {
    throw Object.assign(new Error('Request failed with status code 401'), {
      code: 'ERR_BAD_REQUEST',
      config: { headers: { Authorization: 'Bearer eyJ-client-secret-token' } },
    });
  }

  @Get('leaky-url')
  leakyUrl(): never {
    throw new Error('connect failed: postgresql://app:url-secret-pw@db.internal:5432/bank');
  }

  @Get('second')
  second(): { ok: true } {
    return { ok: true };
  }

  @AuthRateLimit()
  @Get('auth')
  auth(): { ok: true } {
    return { ok: true };
  }

  @AuthRateLimit()
  @Get('auth-other')
  authOther(): { ok: true } {
    return { ok: true };
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('platform', () => {
  let testApp: TestApp | undefined;

  async function boot(overrides: Partial<AppConfig> = {}): Promise<TestApp> {
    testApp = await createTestApp(overrides, { imports: [ProbeModule] });
    return testApp;
  }

  const http = (): ReturnType<typeof request> => {
    if (!testApp) throw new Error('boot() first');
    return request(testApp.app.getHttpServer());
  };

  afterEach(async () => {
    await testApp?.close();
    testApp = undefined;
  });

  describe('security headers and CORS', () => {
    it('sets helmet headers', async () => {
      await boot();
      const res = await http().get('/v1/probe');

      expect(res.status).toBe(200);
      expect(res.headers['content-security-policy']).toBeDefined();
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    });

    it('stays closed to an unlisted origin and opens to a listed one', async () => {
      await boot({ corsOrigins: [ORIGIN] });

      const blocked = await http().get('/v1/probe').set('Origin', 'https://evil.example.com');
      expect(blocked.headers['access-control-allow-origin']).toBeUndefined();

      const allowed = await http().get('/v1/probe').set('Origin', ORIGIN);
      expect(allowed.headers['access-control-allow-origin']).toBe(ORIGIN);
    });

    it('is closed to every origin when none is configured', async () => {
      await boot();
      const res = await http().get('/v1/probe').set('Origin', ORIGIN);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('errors before and inside the router', () => {
    it('answers an oversized body with 413 problem+json and a request id', async () => {
      await boot();
      const res = await http()
        .post('/v1/probe/echo')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ name: 'x'.repeat(101 * 1024) }));

      expect(res.status).toBe(413);
      expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
      expect(res.body).toMatchObject({
        type: 'about:blank',
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        requestId: res.headers['x-request-id'],
      });
    });

    it('accepts a body just under the 100 kB limit', async () => {
      await boot();
      const res = await http()
        .post('/v1/probe/echo')
        .send({ name: 'x'.repeat(99 * 1024) });
      expect(res.status).toBe(201);
    });

    it('answers malformed JSON with 400 problem+json', async () => {
      await boot();
      const res = await http()
        .post('/v1/probe/echo')
        .set('Content-Type', 'application/json')
        .send('{"name": ');

      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
      expect(res.body).toMatchObject({ status: 400, requestId: res.headers['x-request-id'] });
    });

    it.each([
      ['malformed JSON', {}, '{"name":marker99}', 400, 'The request body is not valid JSON'],
      ['a body that is not JSON at all', {}, 'marker99', 400, 'The request body is not valid JSON'],
      [
        'an unknown charset',
        { 'Content-Type': 'application/json; charset=utf-marker99' },
        '{}',
        415,
        'The charset of the request body is not supported',
      ],
      [
        'an unknown content encoding',
        { 'Content-Encoding': 'marker99' },
        '{}',
        415,
        'The content encoding of the request body is not supported',
      ],
      [
        'a body that is not gzip as announced',
        { 'Content-Encoding': 'gzip' },
        'marker99',
        400,
        'The request body could not be read',
      ],
    ])(
      'answers %s with a fixed detail that echoes nothing',
      async (_n, headers, body, status, detail) => {
        const { logLines } = await boot();
        const res = await http()
          .post('/v1/probe/echo')
          .set({ 'Content-Type': 'application/json', ...headers })
          .send(body);

        expect(res.body).toMatchObject({ status, detail });
        expect(res.text).not.toContain('marker99');
        const lines = logLines().filter((line) => line.includes(res.headers['x-request-id'] ?? ''));
        expect(lines).toHaveLength(1);
        expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({
          level: 40,
          requestId: res.headers['x-request-id'],
          status,
          code: (res.body as { code: string }).code,
        });
        expect(logLines().join('\n')).not.toContain('marker99');
      },
    );

    it('refuses an unknown body field with VALIDATION_FAILED and its path', async () => {
      await boot();
      const res = await http().post('/v1/probe/echo').send({ name: 'ana', extra: 1 });

      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
      expect(res.body).toMatchObject({
        code: 'VALIDATION_FAILED',
        requestId: res.headers['x-request-id'],
        errors: [{ path: '', message: expect.stringContaining('extra') as string }],
      });
    });

    it('names the offending field when a value is invalid', async () => {
      await boot();
      const res = await http().post('/v1/probe/echo').send({ name: '' });
      expect(res.body).toMatchObject({ errors: [{ path: 'name' }] });
    });

    it('answers an unknown route with 404 problem+json', async () => {
      await boot();
      const res = await http().get('/v1/nope?token=query-secret');

      expect(res.status).toBe(404);
      expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
      expect(res.body).toMatchObject({
        status: 404,
        code: 'NOT_FOUND',
        detail: 'This route does not exist',
        requestId: res.headers['x-request-id'],
      });
    });

    it('maps a domain error through its kind', async () => {
      await boot();
      const res = await http().get('/v1/probe/conflict');

      expect(res.status).toBe(409);
      expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
      expect(res.body).toMatchObject({ code: 'PROBE_CONFLICT', detail: 'Already there' });
    });

    it('hides the cause of an unexpected error and logs it', async () => {
      const { logLines } = await boot();
      const res = await http().get('/v1/probe/boom');

      expect(res.status).toBe(500);
      expect(res.body).toMatchObject({ code: 'INTERNAL_ERROR', detail: 'Unexpected error' });
      expect(JSON.stringify(res.body)).not.toContain('ECONNREFUSED');
      expect(logLines().join('\n')).toContain('ECONNREFUSED');
    });
  });

  describe('request id', () => {
    it('generates a UUID when none is sent', async () => {
      await boot();
      const res = await http().get('/v1/probe');
      expect(res.headers['x-request-id']).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
    });

    it('keeps a valid incoming id', async () => {
      await boot();
      const res = await http().get('/v1/probe').set('X-Request-Id', 'client-id_12345');
      expect(res.headers['x-request-id']).toBe('client-id_12345');
    });

    it.each(['short', 'has spaces in it!', 'a'.repeat(65), 'bad\u00e9char-12345'])(
      'replaces an invalid incoming id (%s)',
      async (incoming) => {
        await boot();
        const res = await http().get('/v1/probe').set('X-Request-Id', incoming);
        expect(res.headers['x-request-id']).not.toBe(incoming);
        expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
      },
    );

    it('is the same id in the header, the error body and the log line', async () => {
      const { logLines } = await boot();
      const res = await http().get('/v1/probe/conflict').set('X-Request-Id', 'trace-me-123456');

      expect(res.headers['x-request-id']).toBe('trace-me-123456');
      expect(res.body).toMatchObject({ requestId: 'trace-me-123456' });
      const logged = logLines()
        .filter((line) => line.includes('trace-me-123456'))
        .map((line) => JSON.parse(line) as { req?: { id?: string; url?: string } });
      expect(logged).toHaveLength(1);
      expect(logged[0]?.req?.url).toBe('/v1/probe/conflict');
      expect(logged[0]?.req?.id).toBe('trace-me-123456');
    });
  });

  describe('logging', () => {
    it('logs only an allow-list of request fields', async () => {
      const { logLines } = await boot();

      await http()
        .get('/v1/probe?token=query-secret-value&page=2')
        .set('Authorization', 'Bearer eyJ-super-secret-token-value')
        .set('Cookie', 'session=cookie-secret-value')
        .set('X-Api-Key', 'api-key-secret-value')
        .set('Proxy-Authorization', 'Basic proxy-secret-value')
        .set('User-Agent', 'probe-agent/1.0');

      const output = logLines().join('\n');
      const entry = logLines()
        .map((line) => JSON.parse(line) as { req?: { url?: string; headers?: object } })
        .find((e) => e.req?.url === '/v1/probe');
      expect(entry?.req?.headers).toEqual({ 'user-agent': 'probe-agent/1.0' });
      for (const secret of [
        'eyJ-super-secret-token-value',
        'cookie-secret-value',
        'api-key-secret-value',
        'proxy-secret-value',
        'query-secret-value',
      ]) {
        expect(output).not.toContain(secret);
      }
    });

    it('masks the password of a request line that carries a whole URL', async () => {
      const { app, logLines } = await boot();
      await app.listen(0, '127.0.0.1');
      const { port } = app.getHttpServer().address() as AddressInfo;
      // Proxies write the request line like this; supertest never does.
      await new Promise((resolve, reject) => {
        const path = 'http://ana:url-secret-pw@bank.test/v1/probe';
        get({ host: '127.0.0.1', port, path }, (res) => res.resume().on('end', resolve)).on(
          'error',
          reject,
        );
      });

      const output = logLines().join('\n');
      expect(output).toContain('http://ana:***@bank.test/v1/probe');
      expect(output).not.toContain('url-secret-pw');
    });

    it.each([
      ['the client a trusted proxy reports', ['loopback'], '9.9.9.9'],
      ['the connection when no proxy is trusted', false as const, '127.0.0.1'],
    ])('records the address the rate limit counts: %s', async (_name, trustProxy, expected) => {
      const { logLines } = await boot({ trustProxy });
      await http().get('/v1/probe').set('X-Forwarded-For', '1.1.1.1, 9.9.9.9');

      const { req } = JSON.parse(logLines().at(-1) ?? '{}') as { req?: { remoteAddress?: string } };
      expect(req?.remoteAddress?.replace('::ffff:', '')).toBe(expected);
    });

    it('keeps credentials carried by an error out of the log', async () => {
      const { logLines } = await boot();

      await http().get('/v1/probe/leaky-client');
      await http().get('/v1/probe/leaky-url');

      const output = logLines().join('\n');
      expect(output).toContain('Request failed with status code 401');
      expect(output).toContain('ERR_BAD_REQUEST');
      expect(output).toContain('postgresql://app:***@db.internal:5432/bank');
      expect(output).not.toContain('eyJ-client-secret-token');
      expect(output).not.toContain('url-secret-pw');
    });

    it('never writes a request body to the log', async () => {
      const { logLines } = await boot();

      await http()
        .post('/v1/probe/echo')
        .send({ name: 'body-marker-ana', password: 'hunter2-hunter2', extra: 'body-marker-x' });

      const output = logLines().join('\n');
      expect(output).toContain('/v1/probe/echo');
      expect(output).not.toContain('body-marker');
      expect(output).not.toContain('hunter2');
    });

    it('stays quiet for /health and /health/..., but logs look-alike paths', async () => {
      const { logLines } = await boot();

      await http().get('/health/live');
      await http().get('/healthz');
      await http().get('/health-admin');

      const urls = logLines()
        .map((line) => (JSON.parse(line) as { req?: { url?: string } }).req?.url)
        .filter(Boolean);
      expect(urls).toEqual(expect.arrayContaining(['/healthz', '/health-admin']));
      expect(urls).not.toContain('/health/live');
    });
  });

  describe('rate limit', () => {
    it('answers request 101 in a minute with 429, Retry-After and problem+json', async () => {
      await boot();
      for (let i = 0; i < 100; i += 1) {
        const res = await http().get('/v1/probe');
        expect(res.status).toBe(200);
      }
      const limited = await http().get('/v1/probe');

      expect(limited.status).toBe(429);
      expect(limited.headers['retry-after']).toMatch(/^\d+$/);
      expect(limited.headers['content-type']).toMatch(PROBLEM_JSON);
      expect(limited.body).toMatchObject({
        status: 429,
        code: 'TOO_MANY_REQUESTS',
        detail: 'Too many requests, try again later',
        requestId: limited.headers['x-request-id'],
      });
    });

    it('counts one bucket per IP across all routes', async () => {
      await boot();
      for (let i = 0; i < 50; i += 1) {
        expect((await http().get('/v1/probe')).status).toBe(200);
        expect((await http().get('/v1/probe/second')).status).toBe(200);
      }
      const limited = await http().get('/v1/probe/second');

      expect(limited.status).toBe(429);
      expect(limited.headers['retry-after']).toMatch(/^\d+$/);
      expect((await http().get('/v1/probe')).status).toBe(429);
    });

    it('never limits the liveness probe', async () => {
      await boot({ rateLimit: { limit: 2, ttlSeconds: 60, authLimit: 5 } });
      for (let i = 0; i < 10; i += 1) {
        const res = await http().get('/health/live');
        expect(res.status).toBe(200);
      }
    });

    it('applies the stricter auth budget to a route marked with @AuthRateLimit()', async () => {
      await boot({ rateLimit: { limit: 100, ttlSeconds: 60, authLimit: 2 } });

      expect((await http().get('/v1/probe/auth')).status).toBe(200);
      expect((await http().get('/v1/probe/auth')).status).toBe(200);
      const limited = await http().get('/v1/probe/auth');
      expect(limited.status).toBe(429);
      expect(limited.headers['retry-after']).toBeDefined();
      // Other routes keep their own, larger budget.
      expect((await http().get('/v1/probe')).status).toBe(200);
    });

    it('gives each @AuthRateLimit() route its own bucket', async () => {
      await boot({ rateLimit: { limit: 100, ttlSeconds: 60, authLimit: 1 } });

      expect((await http().get('/v1/probe/auth')).status).toBe(200);
      expect((await http().get('/v1/probe/auth')).status).toBe(429);
      expect((await http().get('/v1/probe/auth-other')).status).toBe(200);
      expect((await http().get('/v1/probe/auth-other')).status).toBe(429);
    });

    it('ignores X-Forwarded-For when TRUST_PROXY is unset', async () => {
      await boot({ rateLimit: { limit: 3, ttlSeconds: 60, authLimit: 5 } });
      for (const ip of ['1.1.1.1', '2.2.2.2', '3.3.3.3']) {
        expect((await http().get('/v1/probe').set('X-Forwarded-For', ip)).status).toBe(200);
      }
      const spoofed = await http().get('/v1/probe').set('X-Forwarded-For', '4.4.4.4');
      expect(spoofed.status).toBe(429);
    });

    it('keys on the client address a trusted proxy reports, not on a spoofed left-most entry', async () => {
      await boot({
        trustProxy: ['loopback'],
        rateLimit: { limit: 1, ttlSeconds: 60, authLimit: 5 },
      });
      const get = (forwarded: string): Promise<{ status: number }> =>
        http().get('/v1/probe').set('X-Forwarded-For', forwarded);

      // The proxy appends the real client (9.9.9.9); the client forged what comes before.
      expect((await get('1.1.1.1, 9.9.9.9')).status).toBe(200);
      expect((await get('2.2.2.2, 9.9.9.9')).status).toBe(429);
      expect((await get('8.8.8.8')).status).toBe(200);
    });
  });

  describe('OpenAPI', () => {
    it('lists a probe route with its Zod schema', async () => {
      await boot();
      const res = await http().get('/docs-json');

      expect(res.status).toBe(200);
      const body = (res.body as { paths: Record<string, unknown> }).paths['/v1/probe/echo'];
      expect(body).toMatchObject({
        post: {
          requestBody: {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { name: { type: 'string' } },
                  required: ['name'],
                  additionalProperties: false,
                },
              },
            },
          },
        },
      });
    });

    it('documents the error body on every operation, also on one that says nothing about it', async () => {
      await boot();
      const document = (await http().get('/docs-json')).body as OpenAPIObject;
      const operations = Object.entries(document.paths).flatMap(([path, item]) =>
        Object.entries(item).map(([method, operation]) => ({
          name: `${method} ${path}`,
          responses: (operation as OperationObject).responses,
        })),
      );

      expect(operations.map(({ name }) => name)).toEqual(
        expect.arrayContaining(['get /v1/probe', 'post /v1/auth/login', 'get /health/ready']),
      );
      for (const { name, responses } of operations) {
        expect(responses['default'], name).toEqual({
          description: expect.stringMatching(/\S/) as string,
          content: {
            'application/problem+json': {
              schema: { $ref: '#/components/schemas/ProblemDetails' },
            },
          },
        });
      }
    });

    it('describes the error body as the API sends it', async () => {
      await boot();
      const document = (await http().get('/docs-json')).body as OpenAPIObject;
      const schema = document.components?.schemas?.['ProblemDetails'] as SchemaObject;
      const invalid = (await http().post('/v1/probe/echo').send({ name: '' })).body as object;
      const conflict = (await http().get('/v1/probe/conflict')).body as object;

      // `errors` comes only with a failed validation; every other field is always there.
      expect(Object.keys(schema.properties ?? {}).sort()).toEqual(Object.keys(invalid).sort());
      expect(schema.required?.toSorted()).toEqual(Object.keys(conflict).sort());
    });

    it('serves the health routes outside versioning', async () => {
      await boot();
      const res = await http().get('/docs-json');
      expect(Object.keys((res.body as { paths: object }).paths)).toContain('/health/live');
    });

    it('is a 404 problem+json when disabled', async () => {
      await boot({ openApiEnabled: false });
      const res = await http().get('/docs-json');
      expect(res.status).toBe(404);
      expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
    });
  });
});
