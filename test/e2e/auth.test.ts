import { Controller, Get } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DiscoveryModule } from '@nestjs/core';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type AuthenticatedUser, CurrentUser } from '../../src/modules/auth/index.js';
import { Public } from '../../src/shared/http/public.decorator.js';
import { TEST_PASSWORD, signUp } from '../support/auth.js';
import { type TestApp, createTestApp } from '../support/create-test-app.js';
import { type TestDatabase, createTestDatabase } from '../support/postgres.js';
import { registeredRoutes } from '../support/routes.js';
import { testConfig } from '../support/test-config.js';

const NO_RATE_LIMIT = { limit: 10_000, ttlSeconds: 60, authLimit: 10_000 };
const REFUSED = { status: 401, code: 'INVALID_REFRESH_TOKEN' };

interface SignOptions {
  secret?: string;
  algorithm?: 'HS256' | 'none';
  exp?: number;
  iss?: string;
  aud?: string;
}

interface SessionBody {
  accessToken: string;
  refreshToken: string;
}

@Controller('probe')
class ProbeController {
  /** A route added without thinking about authentication: no decorator at all. */
  @Get('forgotten')
  forgotten(): { ok: true } {
    return { ok: true };
  }

  @Get('caller')
  caller(@CurrentUser() user: AuthenticatedUser): AuthenticatedUser {
    return user;
  }

  /** A mistake: nobody is authenticated here. Hidden from OpenAPI, which must not hide it from the route test. */
  @Public()
  @ApiExcludeEndpoint()
  @Get('public-caller')
  publicCaller(@CurrentUser() user: AuthenticatedUser): AuthenticatedUser {
    return user;
  }
}

describe('auth', () => {
  let db: TestDatabase;
  let testApp: TestApp;

  beforeAll(async () => {
    db = await createTestDatabase();
    testApp = await createTestApp(
      { databaseUrl: db.url, rateLimit: NO_RATE_LIMIT },
      { imports: [DiscoveryModule], controllers: [ProbeController] },
    );
  });

  afterAll(async () => {
    await testApp.close();
    await db.drop();
  });

  const http = (): ReturnType<typeof request> => request(testApp.app.getHttpServer());
  // An async function, so the request is sent at once and not when the result is awaited.
  const post = async (path: string, body: object): Promise<request.Response> =>
    http().post(`/v1/auth/${path}`).send(body);
  const refresh = (refreshToken: string): Promise<request.Response> =>
    post('refresh', { refreshToken });
  const me = async (authorization?: string): Promise<request.Response> =>
    authorization === undefined
      ? http().get('/v1/auth/me')
      : http().get('/v1/auth/me').set('Authorization', authorization);

  describe('happy path', () => {
    it('registers, logs in, reads the user, refreshes and logs out', async () => {
      const credentials = { email: 'ana@example.com', password: TEST_PASSWORD };

      const registered = await post('register', { ...credentials, email: ' Ana@Example.com ' });
      expect(registered.status).toBe(201);
      expect(registered.body).toEqual({
        id: expect.any(String) as string,
        email: 'ana@example.com',
        createdAt: expect.stringMatching(/^\d{4}-.*Z$/) as string,
      });

      const login = await post('login', credentials);
      expect(login.status).toBe(200);
      expect(login.body).toEqual({
        accessToken: expect.any(String) as string,
        refreshToken: expect.stringMatching(/^[\w-]{43}$/) as string,
        expiresInSeconds: 900,
        tokenType: 'Bearer',
      });
      const first = login.body as SessionBody;

      const current = await me(`Bearer ${first.accessToken}`);
      expect(current.status).toBe(200);
      expect(current.body).toEqual(registered.body);

      const refreshed = await refresh(first.refreshToken);
      expect(refreshed.status).toBe(200);
      expect(Object.keys(refreshed.body as object).sort()).toEqual(
        Object.keys(login.body as object).sort(),
      );
      const second = refreshed.body as SessionBody;
      expect(second.refreshToken).not.toBe(first.refreshToken);
      expect((await me(`Bearer ${second.accessToken}`)).status).toBe(200);

      const loggedOut = await post('logout', { refreshToken: second.refreshToken });
      expect(loggedOut.status).toBe(204);
      expect(loggedOut.text).toBe('');
      expect((await refresh(second.refreshToken)).body).toMatchObject(REFUSED);
    });

    it('stores hashes only', async () => {
      const { refreshToken, userId } = await signUp(testApp.app);
      const [user] = await db.query(`SELECT * FROM users WHERE id = '${userId}'`);
      const [token] = await db.query(`SELECT * FROM refresh_tokens WHERE user_id = '${userId}'`);

      expect(user?.['password_hash']).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
      expect(token?.['token_hash']).toBe(createHash('sha256').update(refreshToken).digest('hex'));
      expect(JSON.stringify([user, token])).not.toContain(refreshToken);
      expect(JSON.stringify([user, token])).not.toContain(TEST_PASSWORD);
    });

    it('answers logout with 204 for an unknown token', async () => {
      expect((await post('logout', { refreshToken: 'never-issued' })).status).toBe(204);
    });
  });

  describe('register and login', () => {
    it('answers 409 for an email that is taken', async () => {
      await signUp(testApp.app, 'taken@example.com');
      const res = await post('register', { email: 'TAKEN@example.com', password: TEST_PASSWORD });
      expect(res.body).toMatchObject({ status: 409, code: 'EMAIL_ALREADY_REGISTERED' });
    });

    it('lets one of four concurrent registrations of an email win', async () => {
      const body = { email: 'race@example.com', password: TEST_PASSWORD };
      const responses = await Promise.all([1, 2, 3, 4].map(() => post('register', body)));
      expect(responses.map((res) => res.status).sort()).toEqual([201, 409, 409, 409]);
      expect(await db.query("SELECT 1 FROM users WHERE email = 'race@example.com'")).toHaveLength(
        1,
      );
    });

    it.each([
      ['an invalid email', { email: 'nope', password: TEST_PASSWORD }, 'email'],
      ['11 characters', { email: 'a@example.com', password: 'x'.repeat(11) }, 'password'],
      ['129 characters', { email: 'a@example.com', password: 'x'.repeat(129) }, 'password'],
      [
        'a password that is not text',
        { email: 'a@example.com', password: 123456789012 },
        'password',
      ],
      ['an unknown field', { email: 'a@example.com', password: TEST_PASSWORD, role: 'admin' }, ''],
    ])(
      'refuses to register with %s, naming the field and not its value',
      async (_n, body, path) => {
        const res = await post('register', body);
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED', errors: [{ path }] });
        expect(res.text).not.toContain(String(body.password));
      },
    );

    it('refuses to log in with 129 characters before hashing them', async () => {
      const res = await post('login', { email: 'a@example.com', password: 'x'.repeat(129) });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ errors: [{ path: 'password' }] });
    });

    it('answers an unknown email and a wrong password identically', async () => {
      await signUp(testApp.app, 'known@example.com');
      const wrong = await post('login', { email: 'known@example.com', password: 'wrong password' });
      const unknown = await post('login', { email: 'nobody@example.com', password: TEST_PASSWORD });

      expect(wrong.body).toMatchObject({ status: 401, code: 'INVALID_CREDENTIALS' });
      const withoutId = (res: request.Response): object => ({
        ...(res.body as object),
        requestId: undefined,
      });
      expect(withoutId(unknown)).toEqual(withoutId(wrong));
    });
  });

  describe('stored email', () => {
    const insert = (email: string): Promise<unknown> =>
      db.query(
        `INSERT INTO users (id, email, password_hash, created_at) VALUES (gen_random_uuid(), '${email}', 'x', now())`,
      );

    it.each(['Case@example.com', 'case@Example.com', 'CAFÉ@example.com', 'É@example.com'])(
      'is refused by the database when it is not lowercase: %s',
      async (email) => {
        await expect(insert(email)).rejects.toThrow(/users_email_normalised/);
      },
    );

    it.each([
      ' case@example.com',
      'case@example.com ',
      '\tcase@example.com',
      'a\u00a0b@example.com',
    ])('is refused by the database when it holds white space: %j', async (email) => {
      await expect(insert(email)).rejects.toThrow(/users_email_normalised/);
    });

    it.each(['CAFÉ@Example.com', 'ΟΔΟΣ@example.com', 'İstanbul@example.com'])(
      'is accepted by the database once the domain has normalised it: %s',
      async (email) => {
        const res = await post('register', { email, password: TEST_PASSWORD });
        expect(res.status).toBe(201);
      },
    );

    it('that the domain would refuse is our fault: 500, not 400', async () => {
      const { accessToken, userId } = await signUp(testApp.app);
      await db.query(`UPDATE users SET email = 'broken-${userId}' WHERE id = '${userId}'`);
      const res = await me(`Bearer ${accessToken}`);
      expect(res.body).toMatchObject({ status: 500, code: 'INTERNAL_ERROR' });
      expect(testApp.logLines().join('\n')).toContain(`User ${userId}`);
    });
  });

  describe('refresh token reuse', () => {
    it('kills the family, and the revocation survives the failed request', async () => {
      const { refreshToken, userId } = await signUp(testApp.app);
      const newest = ((await refresh(refreshToken)).body as SessionBody).refreshToken;

      expect((await refresh(refreshToken)).body).toMatchObject(REFUSED);

      const rows = await db.query(
        `SELECT revoked_at IS NOT NULL AS revoked FROM refresh_tokens WHERE user_id = '${userId}'`,
      );
      expect(rows).toEqual([{ revoked: true }, { revoked: true }]);
      expect((await refresh(newest)).body).toMatchObject(REFUSED);
    });

    it('gives one of two concurrent refreshes a session, then the family is dead', async () => {
      const { refreshToken, userId } = await signUp(testApp.app);

      const responses = await Promise.all([refresh(refreshToken), refresh(refreshToken)]);

      expect(responses.map((res) => res.status).sort()).toEqual([200, 401]);
      const winner = responses.find((res) => res.status === 200)?.body as SessionBody;
      expect((await refresh(winner.refreshToken)).body).toMatchObject(REFUSED);
      expect(
        await db.query(
          `SELECT 1 FROM refresh_tokens WHERE user_id = '${userId}' AND revoked_at IS NULL`,
        ),
      ).toEqual([]);
    });

    it('answers 500 and no session when the revocation itself fails', async () => {
      const { refreshToken, userId } = await signUp(testApp.app);
      const newest = ((await refresh(refreshToken)).body as SessionBody).refreshToken;
      await db.query(`
        CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS
          $$ BEGIN RAISE EXCEPTION 'revocation refused'; END $$;
        CREATE TRIGGER refuse_revocation BEFORE UPDATE OF revoked_at ON refresh_tokens
          FOR EACH ROW WHEN (NEW.user_id = '${userId}') EXECUTE FUNCTION refuse();
      `);
      try {
        const res = await refresh(refreshToken);
        expect(res.status).toBe(500);
        expect(res.text).not.toContain('Token"');
      } finally {
        await db.query('DROP TRIGGER refuse_revocation ON refresh_tokens; DROP FUNCTION refuse()');
      }
      // The reuse is caught as soon as the database works again.
      expect((await refresh(refreshToken)).status).toBe(401);
      expect((await refresh(newest)).status).toBe(401);
    });

    it('refuses an expired token', async () => {
      const { refreshToken, userId } = await signUp(testApp.app);
      await db.query(
        `UPDATE refresh_tokens SET expires_at = now() - interval '1 second' WHERE user_id = '${userId}'`,
      );
      expect((await refresh(refreshToken)).body).toMatchObject(REFUSED);
    });
  });

  describe('guard', () => {
    // Every route a caller may use without a token. A new one fails the test below until it is
    // added here on purpose.
    const PUBLIC_ROUTES = [
      'GET /health/live',
      'GET /health/ready',
      'POST /v1/auth/login',
      'POST /v1/auth/logout',
      'POST /v1/auth/refresh',
      'POST /v1/auth/register',
    ];

    it('answers 401 without a token on every route that is not public', async () => {
      const routes = registeredRoutes(testApp.app);
      const open: string[] = [];
      for (const { method, path } of routes) {
        const url = path.replaceAll(/:\w+/g, '0b0c7e0e-5f0a-4c59-8f43-2a3f6a1f7c11');
        const res = await http()[method](url);
        if (res.status !== 401) open.push(`${method.toUpperCase()} ${path}`);
        else expect(res.body).toMatchObject({ status: 401, code: 'INVALID_ACCESS_TOKEN' });
      }

      expect(routes).toContainEqual({ method: 'get', path: '/v1/probe/forgotten' });
      expect(routes).toContainEqual({ method: 'get', path: '/v1/auth/me' });
      // The hidden probe proves that a public route cannot escape this list by leaving the docs.
      expect(open.sort()).toEqual([...PUBLIC_ROUTES, 'GET /v1/probe/public-caller'].sort());
    });

    it('checks at least every documented route', async () => {
      const { paths } = (await http().get('/docs-json')).body as { paths: Record<string, object> };
      const known = registeredRoutes(testApp.app).map(({ path }) =>
        path.replaceAll(/:(\w+)/g, '{$1}'),
      );
      expect(known).toEqual(expect.arrayContaining(Object.keys(paths)));
    });

    const { jwt } = testConfig();
    const signer = new JwtService();
    const sign = (
      userId: string,
      { secret = jwt.secret, algorithm = 'HS256', ...claims }: SignOptions = {},
    ): string => {
      const now = Math.floor(Date.now() / 1000);
      const payload = { sub: userId, iss: jwt.issuer, aud: jwt.audience, exp: now + 60, ...claims };
      return signer.sign(payload, { secret, algorithm });
    };

    it('accepts a correct token (control for the cases below)', async () => {
      const { userId } = await signUp(testApp.app);
      expect((await me(`Bearer ${sign(userId)}`)).status).toBe(200);
      expect((await me(`bearer ${sign(userId)}`)).status).toBe(200);
    });

    it.each<[string, SignOptions]>([
      ['expired', { exp: Math.floor(Date.now() / 1000) - 1 }],
      ['signed with another secret', { secret: 'another-secret-with-more-than-32-characters' }],
      ['with alg none', { secret: '', algorithm: 'none' }],
      ['with a wrong issuer', { iss: 'someone-else' }],
      ['with a wrong audience', { aud: 'other-clients' }],
    ])('refuses a token %s', async (_name, options) => {
      const { userId } = await signUp(testApp.app);
      const res = await me(`Bearer ${sign(userId, options)}`);
      expect(res.body).toMatchObject({ status: 401, code: 'INVALID_ACCESS_TOKEN' });
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(res.headers['www-authenticate']).toBe('Bearer');
    });

    it('refuses a header that is not one bearer token', async () => {
      const { accessToken, refreshToken } = await signUp(testApp.app);
      for (const header of [
        accessToken,
        `Basic ${accessToken}`,
        'Bearer',
        `Bearer ${accessToken} extra`,
        `Bearer ${refreshToken}`,
      ]) {
        expect((await me(header)).status).toBe(401);
      }
    });

    it('hands the caller to a handler through @CurrentUser(), and fails on a public route', async () => {
      const { accessToken, userId } = await signUp(testApp.app);
      const get = (path: string) =>
        http().get(`/v1/probe/${path}`).set('Authorization', `Bearer ${accessToken}`);
      expect((await get('caller')).body).toEqual({ id: userId });
      expect((await get('public-caller')).status).toBe(500);
    });

    it('answers /me with 401 when the user of a valid token no longer exists', async () => {
      const { accessToken, userId } = await signUp(testApp.app);
      await db.query(`DELETE FROM users WHERE id = '${userId}'`);
      const res = await me(`Bearer ${accessToken}`);
      expect(res.body).toMatchObject({ status: 401, code: 'INVALID_ACCESS_TOKEN' });
    });
  });
});

describe('auth rate limit', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(async () => {
    await db.drop();
  });

  // Each test boots its own app, so it starts with empty counters.
  async function withApp(
    overrides: Parameters<typeof createTestApp>[0],
    run: (http: ReturnType<typeof request>) => Promise<void>,
  ): Promise<void> {
    const testApp = await createTestApp({ databaseUrl: db.url, ...overrides });
    try {
      await run(request(testApp.app.getHttpServer()));
    } finally {
      await testApp.close();
    }
  }

  it.each(['login', 'register'])('answers the sixth %s in a minute with 429', async (route) => {
    await withApp({}, async (http) => {
      const send = () =>
        http
          .post(`/v1/auth/${route}`)
          .send({ email: 'limit@example.com', password: TEST_PASSWORD });
      for (let i = 0; i < 5; i += 1) expect((await send()).status).not.toBe(429);
      const sixth = await send();
      expect(sixth.status).toBe(429);
      expect(sixth.headers['retry-after']).toMatch(/^\d+$/);
    });
  });

  it('counts requests without a token, so guessing tokens is limited too', async () => {
    await withApp({ rateLimit: { limit: 2, ttlSeconds: 60, authLimit: 5 } }, async (http) => {
      expect((await http.get('/v1/auth/me')).status).toBe(401);
      expect((await http.get('/v1/auth/me')).status).toBe(401);
      expect((await http.get('/v1/auth/me')).status).toBe(429);
    });
  });
});

describe('auth secrets', () => {
  it('never reach the log or an error body, not even when the database fails', async () => {
    const db = await createTestDatabase();
    const testApp = await createTestApp({
      databaseUrl: db.url,
      rateLimit: NO_RATE_LIMIT,
      logLevel: 'trace',
    });
    try {
      const http = request(testApp.app.getHttpServer());
      const post = (path: string, body: object) => http.post(`/v1/auth/${path}`).send(body);
      const email = 'secret@example.com';
      const first = await signUp(testApp.app, email);
      const second = (await post('refresh', { refreshToken: first.refreshToken }))
        .body as SessionBody;
      const [stored] = await db.query('SELECT password_hash FROM users');

      const failures = [
        await post('login', { email, password: 'a wrong password' }),
        await post('register', { email, password: TEST_PASSWORD }),
        await post('register', { email, password: 'too short' }),
        await post('refresh', { refreshToken: first.refreshToken }),
        await post('refresh', { refreshToken: second.refreshToken, extra: 1 }),
        await http.get('/v1/auth/me').set('Authorization', `Bearer ${first.accessToken}x`),
      ];
      expect(failures.map((res) => res.status)).toEqual([401, 409, 400, 401, 400, 401]);

      // The secret is where the JSON breaks: V8 quotes that part of the input in its message.
      const malformed = [
        ['login', `{"email":"${email}","password":hunter2secret99}`],
        ['register', `{"email":"${email}","password":"hunter2secret99}`],
        ['refresh', `{"refreshToken":${second.refreshToken}}`],
        ['logout', second.refreshToken],
      ] as const;
      for (const [path, body] of malformed) {
        const res = await http
          .post(`/v1/auth/${path}`)
          .set('Content-Type', 'application/json')
          .send(body);
        expect(res.body).toMatchObject({
          status: 400,
          detail: 'The request body is not valid JSON',
        });
        expect(res.text).not.toContain('hunter2');
        expect(res.text).not.toContain(second.refreshToken.slice(0, 6));
      }

      await db.query('ALTER TABLE users RENAME TO users_gone');
      await db.query('ALTER TABLE refresh_tokens RENAME TO refresh_tokens_gone');
      failures.push(
        await post('login', { email, password: TEST_PASSWORD }),
        await post('register', { email: 'new@example.com', password: TEST_PASSWORD }),
        await post('refresh', { refreshToken: second.refreshToken }),
        await post('logout', { refreshToken: second.refreshToken }),
        await http.get('/v1/auth/me').set('Authorization', `Bearer ${second.accessToken}`),
      );
      expect(failures.slice(6).map((res) => res.status)).toEqual([500, 500, 500, 500, 500]);

      const log = testApp.logLines().join('\n');
      // The log is really being captured, errors included.
      expect(log).toContain('/v1/auth/login');
      expect(log).toContain('PrismaClientKnownRequestError');
      const output = log + failures.map((res) => res.text).join('\n');
      const signature = (jwt: string): string => jwt.split('.')[2] ?? 'missing';
      for (const secret of [
        TEST_PASSWORD,
        'a wrong password',
        'too short',
        'hunter2',
        first.refreshToken,
        second.refreshToken,
        second.refreshToken.slice(0, 6),
        signature(first.accessToken),
        signature(second.accessToken),
        stored?.['password_hash'] as string,
        '$argon2id$',
      ]) {
        expect(output).not.toContain(secret);
      }
    } finally {
      await testApp.close();
      await db.drop();
    }
  });
});
