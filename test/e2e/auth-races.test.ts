import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signUp } from '../support/auth.js';
import { type TestApp, createTestApp } from '../support/create-test-app.js';
import { type TestDatabase, createTestDatabase } from '../support/postgres.js';

const GATE = 4242;

/**
 * Two requests meet inside the database at a moment this file chooses. A trigger makes the first
 * one stop at a gate (an advisory lock the test holds) with its writes done but not committed. The
 * second starts only then, and the gate opens only once Postgres reports both as waiting.
 */
describe('revocation against a concurrent rotation', () => {
  let db: TestDatabase;
  let testApp: TestApp;
  let gate: pg.Client;

  beforeAll(async () => {
    db = await createTestDatabase();
    testApp = await createTestApp({
      databaseUrl: db.url,
      rateLimit: { limit: 1_000, ttlSeconds: 60, authLimit: 1_000 },
    });
    gate = new pg.Client({ connectionString: db.url });
    await gate.connect();
    await db.query(`
      CREATE FUNCTION wait_at_gate() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        PERFORM pg_advisory_xact_lock(${String(GATE)});
        RETURN NULL;
      END $$;
      CREATE TRIGGER rotation_stops AFTER INSERT ON refresh_tokens
        FOR EACH ROW EXECUTE FUNCTION wait_at_gate();
      CREATE TRIGGER revocation_stops AFTER UPDATE OF revoked_at ON refresh_tokens
        FOR EACH STATEMENT EXECUTE FUNCTION wait_at_gate();
    `);
  });

  afterAll(async () => {
    await gate.end();
    await testApp.close();
    await db.drop();
  });

  const post = async (route: string, refreshToken: string): Promise<request.Response> =>
    request(testApp.app.getHttpServer()).post(`/v1/auth/${route}`).send({ refreshToken });
  const tokenOf = (res: request.Response): string =>
    (res.body as { refreshToken: string }).refreshToken;
  const closeGate = (): Promise<unknown> => gate.query(`SELECT pg_advisory_lock(${String(GATE)})`);
  const openGate = (): Promise<unknown> => gate.query(`SELECT pg_advisory_unlock(${String(GATE)})`);

  /** Resolves when exactly `count` sessions of this database wait for a lock. */
  async function untilWaiting(count: number): Promise<void> {
    await expect
      .poll(
        async () =>
          (
            await gate.query<{ n: number }>(
              "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
            )
          ).rows[0]?.n,
        { timeout: 5_000, interval: 20 },
      )
      .toBe(count);
  }

  async function meet(
    first: () => Promise<request.Response>,
    second: () => Promise<request.Response>,
  ): Promise<[request.Response, request.Response]> {
    await closeGate();
    try {
      const running = first();
      await untilWaiting(1);
      const late = second();
      await untilWaiting(2);
      await openGate();
      return await Promise.all([running, late]);
    } finally {
      // Harmless when the gate is already open; keeps one failure from blocking the next test.
      await gate.query('SELECT pg_advisory_unlock_all()');
    }
  }

  const liveTokens = (userId: string): Promise<unknown[]> =>
    db.query(
      `SELECT id FROM refresh_tokens WHERE user_id = '${userId}' AND used_at IS NULL AND revoked_at IS NULL`,
    );

  it.each([
    ['logout', 204],
    ['refresh', 401],
  ])(
    'a %s that starts during a rotation also revokes the token being issued',
    async (route, status) => {
      const { refreshToken: spent, userId } = await signUp(testApp.app);
      const newest = tokenOf(await post('refresh', spent));

      // `spent` is an older token of the family: with `refresh` this is a reuse, not a double click.
      const [rotation, revocation] = await meet(
        () => post('refresh', newest),
        () => post(route, spent),
      );

      expect(rotation.status).toBe(200);
      expect(revocation.status).toBe(status);
      expect(await liveTokens(userId)).toEqual([]);
      expect((await post('refresh', tokenOf(rotation))).status).toBe(401);
    },
  );

  it('a rotation that starts during a logout is refused and issues nothing', async () => {
    const { refreshToken, userId } = await signUp(testApp.app);

    const [logout, rotation] = await meet(
      () => post('logout', refreshToken),
      () => post('refresh', refreshToken),
    );

    expect(logout.status).toBe(204);
    expect(rotation.status).toBe(401);
    expect(await liveTokens(userId)).toEqual([]);
  });
});
