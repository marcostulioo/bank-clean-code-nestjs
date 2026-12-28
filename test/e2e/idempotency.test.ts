import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AccountRepository } from '../../src/modules/accounts/contract.js';
import { Idempotency } from '../../src/shared/application/idempotency.js';
import { UnitOfWork } from '../../src/shared/application/unit-of-work.js';
import {
  DATABASE_LIMITS,
  DEFAULT_DATABASE_LIMITS,
} from '../../src/shared/database/prisma.service.js';
import { type SignedUpUser, signUp } from '../support/auth.js';
import { Bank, NO_RATE_LIMIT } from '../support/bank.js';
import { type TestApp, createTestApp } from '../support/create-test-app.js';
import { gate, holdAccount, untilWaiting } from '../support/locks.js';
import { type TestDatabase, createTestDatabase } from '../support/postgres.js';
import { type TcpProxy, startTcpProxy } from '../support/tcp-proxy.js';

const REPLAYED = 'idempotency-replayed';
const ORIGIN = 'https://app.example.com';

const expectReplayOf = (first: Response, again: Response): void => {
  expect(first.status).toBe(201);
  expect(first.headers[REPLAYED]).toBeUndefined();
  expect(again.status).toBe(first.status);
  expect(again.headers[REPLAYED]).toBe('true');
  // The text, not the parsed body: the bytes are what a client may have signed or hashed.
  expect(again.text).toBe(first.text);
};

describe('idempotency', () => {
  let db: TestDatabase;
  let testApp: TestApp;
  let bank: Bank;
  let ana: SignedUpUser;
  let bruno: SignedUpUser;

  beforeAll(async () => {
    db = await createTestDatabase();
    testApp = await createTestApp({
      databaseUrl: db.url,
      rateLimit: NO_RATE_LIMIT,
      corsOrigins: [ORIGIN],
    });
    // See transactions.concurrency.test.ts: concurrent requests need a server that stays open.
    await testApp.app.listen(0);
    bank = new Bank(testApp, db);
    ana = await signUp(testApp.app);
    bruno = await signUp(testApp.app);
  });

  afterEach(async () => {
    expect(await bank.inconsistencies()).toEqual([]);
  });

  afterAll(async () => {
    await testApp.close();
    await db.drop();
  });

  const expectReused = (res: Response): void => {
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(res.headers[REPLAYED]).toBeUndefined();
  };

  describe('the key', () => {
    it.each([
      ['missing', null],
      ['empty', ''],
      ['too short', 'a'.repeat(7)],
      ['too long', 'a'.repeat(65)],
      ['with a space', 'key with spaces'],
      ['with other characters', 'key/with+others='],
      ['not ASCII', 'clé-clé-clé'],
    ])('answers 400 on every money route when it is %s', async (_name, key) => {
      const account = await bank.open(ana, 100);
      const to = await bank.open(bruno);
      for (const res of [
        await bank.deposit(ana, account, 1, key),
        await bank.withdraw(ana, account, 1, key),
        await bank.transfer(ana, account, to, 1, key),
      ]) {
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({
          code: 'VALIDATION_FAILED',
          errors: [{ path: 'Idempotency-Key' }],
        });
      }
      expect(await bank.entries(account)).toEqual([100]);
    });

    it.each(['A-z_0-9x', 'k'.repeat(64)])('accepts %s', async (key) => {
      const account = await bank.open(ana);
      expect((await bank.deposit(ana, account, 1, key)).status).toBe(201);
    });
  });

  describe('a replay', () => {
    it('returns the first response of each route, byte for byte, and moves nothing', async () => {
      const account = await bank.open(ana, 1_000);
      const to = await bank.open(bruno);
      for (const send of [
        (key: string) => bank.deposit(ana, account, 100, key),
        (key: string) => bank.withdraw(ana, account, 30, key),
        (key: string) => bank.transfer(ana, account, to, 7, key),
      ]) {
        const key = randomUUID();
        expectReplayOf(await send(key), await send(key));
      }
      expect(await bank.entries(account)).toEqual([1_000, 100, -30, -7]);
      expect(await bank.entries(to)).toEqual([7]);
    });

    it('still answers after the balance changed and the account was closed', async () => {
      const account = await bank.open(ana);
      const key = randomUUID();
      const first = await bank.deposit(ana, account, 100, key);
      await bank.withdraw(ana, account, 100).expect(201);
      expectReplayOf(first, await bank.deposit(ana, account, 100, key));
      await db.query(
        `UPDATE accounts SET status = 'closed', closed_at = now() WHERE id = '${account}'`,
      );
      expectReplayOf(first, await bank.deposit(ana, account, 100, key));
      expect(await bank.entries(account)).toEqual([100, -100]);
    });

    it('recognises the same request in another spelling', async () => {
      const from = await bank.open(ana, 1_000);
      const to = await bank.open(bruno);
      const key = randomUUID();
      const first = await bank.transfer(ana, from, to, 100, key);

      expectReplayOf(
        first,
        await bank.transfer(ana, from.toUpperCase(), to.toUpperCase(), 100, key),
      );
      expectReplayOf(
        first,
        await bank.post(
          ana,
          from,
          'transfers',
          `{ "amountInCents": 1e2, "destinationAccountId": "${to}" }`,
          key,
        ),
      );
      expect(await bank.entries(from)).toEqual([1_000, -100]);
    });

    it('can be seen by a browser client of another origin', async () => {
      const account = await bank.open(ana);
      const res = await bank.deposit(ana, account, 1).set('Origin', ORIGIN);
      expect(res.headers['access-control-expose-headers']).toContain('Idempotency-Replayed');
    });
  });

  describe('the same key for a different request', () => {
    it('answers 422 for another amount, account, destination or route', async () => {
      const account = await bank.open(ana, 1_000);
      const other = await bank.open(ana, 1_000);
      const to = await bank.open(bruno);
      const key = randomUUID();
      const transferKey = randomUUID();
      await bank.deposit(ana, account, 100, key).expect(201);
      await bank.transfer(ana, account, to, 100, transferKey).expect(201);

      expectReused(await bank.deposit(ana, account, 101, key));
      expectReused(await bank.deposit(ana, other, 100, key));
      expectReused(await bank.withdraw(ana, account, 100, key));
      expectReused(await bank.transfer(ana, account, to, 100, key));
      expectReused(await bank.transfer(ana, account, to, 101, transferKey));
      expectReused(await bank.transfer(ana, account, other, 100, transferKey));
      expectReused(await bank.transfer(ana, other, to, 100, transferKey));

      expect(await bank.entries(account)).toEqual([1_000, 100, -100]);
      expect(await bank.entries(other)).toEqual([1_000]);
      expect(await bank.entries(to)).toEqual([100]);
    });

    it('does not answer 422 to another user, who knows nothing about the key', async () => {
      const mine = await bank.open(ana);
      const theirs = await bank.open(bruno);
      const key = randomUUID();
      const first = await bank.deposit(ana, mine, 100, key);
      const second = await bank.deposit(bruno, theirs, 900, key);

      expect([first.status, second.status]).toEqual([201, 201]);
      expect(second.headers[REPLAYED]).toBeUndefined();
      expect(await bank.entries(theirs)).toEqual([900]);

      // Not even for the very same request: the stored response belongs to whoever sent the key.
      const stolen = await bank.deposit(await signUp(testApp.app), mine, 100, key);
      expect(stolen.status).toBe(404);
      expect(stolen.headers[REPLAYED]).toBeUndefined();
    });
  });

  it('stores nothing for a request that failed, so the key can be used again', async () => {
    const account = await bank.open(ana);
    const key = randomUUID();
    await bank.withdraw(ana, account, 100, key).expect(422);
    await bank.deposit(ana, account, 100).expect(201);

    const retry = await bank.withdraw(ana, account, 100, key);
    expect(retry.status).toBe(201);
    expect(retry.headers[REPLAYED]).toBeUndefined();
    expect(await bank.entries(account)).toEqual([100, -100]);
  });

  describe('the port, for any other operation', () => {
    const request = (key: string) => ({ userId: ana.userId, key, fingerprint: 'probe' });

    it('gives back the same JSON text, whatever the order of the keys', async () => {
      const idempotency = testApp.app.get(Idempotency);
      const value = { zeta: 1, b: [{ y: null, x: 'é "quoted" \\ 2026-01-01' }], alpha: 1.5, a: {} };
      const key = randomUUID();

      const first = await idempotency.run(request(key), () => Promise.resolve(value));
      const again = await idempotency.run(request(key), () => Promise.reject(new Error('ran')));

      expect([first.replayed, again.replayed]).toEqual([false, true]);
      expect(JSON.stringify(again.value)).toBe(JSON.stringify(first.value));
    });

    it('fails loudly when a request runs inside another one with the same key', async () => {
      const idempotency = testApp.app.get(Idempotency);
      const key = randomUUID();
      await expect(
        idempotency.run(request(key), async () => {
          await idempotency.run(request(key), () => Promise.resolve({}));
          return {};
        }),
      ).rejects.toThrow(/inside another one/);
      expect(await db.query(`SELECT 1 FROM idempotency_records WHERE key = '${key}'`)).toEqual([]);
    });
  });

  describe('concurrent requests with one key', () => {
    // 10 fill the pool with requests that wait for the first one; 40 also queue for a connection.
    it.each([10, 40])('moves money once for %i of them', async (count) => {
      const account = await bank.open(ana);
      const key = randomUUID();
      const responses = await Promise.all(
        Array.from({ length: count }, () => bank.deposit(ana, account, 100, key)),
      );

      expect(responses.map(({ status }) => status)).toEqual(Array(count).fill(201));
      expect(new Set(responses.map(({ text }) => text)).size).toBe(1);
      expect(responses.filter(({ headers }) => headers[REPLAYED] === 'true')).toHaveLength(
        count - 1,
      );
      expect(await bank.entries(account)).toEqual([100]);
    });

    /** The first request stops at the locked account, with its key taken but not committed. */
    const meet = async (account: string, settle: () => Promise<unknown>) => {
      const key = randomUUID();
      const holding = gate();
      const held = gate();
      const holder = testApp.app.get(UnitOfWork).run(async () => {
        await testApp.app.get(AccountRepository).lockByIds([account]);
        held.open();
        await holding.closed;
      });
      await held.closed;
      const first = bank.deposit(ana, account, 100, key).then((res) => res);
      await untilWaiting(db, 1);
      const second = bank.deposit(ana, account, 100, key).then((res) => res);
      await untilWaiting(db, 2);
      await settle();
      holding.open();
      await holder;
      return Promise.all([first, second]);
    };

    it('makes a duplicate wait for the first and then replays it', async () => {
      const account = await bank.open(ana);
      const [first, second] = await meet(account, () => Promise.resolve());
      expectReplayOf(first, second);
      expect(await bank.entries(account)).toEqual([100]);
    });

    it('lets the waiting duplicate do the work when the first one dies', async () => {
      const account = await bank.open(ana);
      const [first, second] = await meet(account, () =>
        db.query(`
          SELECT pg_terminate_backend(pid) FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'
            AND query LIKE '%FOR UPDATE%'`),
      );
      expect(first.status).toBe(500);
      expect(second.status).toBe(201);
      expect(second.headers[REPLAYED]).toBeUndefined();
      expect(await bank.entries(account)).toEqual([100]);
    });

    it('answers 422 to a different request that waited, and tells it nothing of the first', async () => {
      const account = await bank.open(ana, 100);
      const key = randomUUID();
      const release = await holdAccount(db, account);
      const winner = bank.deposit(ana, account, 11, key).then((res) => res);
      await untilWaiting(db, 1);
      const loser = bank.withdraw(ana, account, 22, key).then((res) => res);
      await untilWaiting(db, 2);
      await release();

      const first = await winner;
      expect(first.status).toBe(201);
      expectReused(await loser);
      const { transactionId } = first.body as { transactionId: string };
      expect((await loser).text).not.toContain(transactionId);
      expect(await bank.entries(account)).toEqual([100, 11]);
    });

    it('leaves the key to those that wait when the first ends in a domain error', async () => {
      const account = await bank.open(ana, 100);
      const key = randomUUID();
      const release = await holdAccount(db, account);
      const refused = bank.withdraw(ana, account, 500, key).then((res) => res);
      await untilWaiting(db, 1);
      const waiting = Array.from({ length: 3 }, () =>
        bank.deposit(ana, account, 7, key).then((res) => res),
      );
      await untilWaiting(db, 4);
      await release();

      expect((await refused).body).toMatchObject({ status: 422, code: 'INSUFFICIENT_FUNDS' });
      const responses = await Promise.all(waiting);
      expect(responses.map(({ status }) => status)).toEqual([201, 201, 201]);
      expect(responses.filter(({ headers }) => headers[REPLAYED] === 'true')).toHaveLength(2);
      expect(await bank.entries(account)).toEqual([100, 7]);
    });

    it('gives a waiting duplicate of a refused request its own refusal, and stores neither', async () => {
      const account = await bank.open(ana, 100);
      const key = randomUUID();
      const release = await holdAccount(db, account);
      const first = bank.withdraw(ana, account, 500, key).then((res) => res);
      await untilWaiting(db, 1);
      const second = bank.withdraw(ana, account, 500, key).then((res) => res);
      await untilWaiting(db, 2);
      await release();

      for (const res of [await first, await second]) {
        expect(res.body).toMatchObject({ status: 422, code: 'INSUFFICIENT_FUNDS' });
        expect(res.headers[REPLAYED]).toBeUndefined();
      }
      expect(await db.query(`SELECT 1 FROM idempotency_records WHERE key = '${key}'`)).toEqual([]);
      expect(await bank.entries(account)).toEqual([100]);
    });
  });
});

// The app cannot know whether a COMMIT that never answered took effect: it reports a failure, and
// only the key tells the client the truth.
describe('a COMMIT that times out', () => {
  let db: TestDatabase;
  let proxy: TcpProxy;
  let testApp: TestApp;
  let bank: Bank;
  let ana: SignedUpUser;

  beforeAll(async () => {
    db = await createTestDatabase();
    proxy = await startTcpProxy(db.url);
    testApp = await createTestApp(
      { databaseUrl: proxy.url, rateLimit: NO_RATE_LIMIT },
      {
        overrides: [
          {
            token: DATABASE_LIMITS,
            value: { ...DEFAULT_DATABASE_LIMITS, statementTimeoutMs: 3_000, queryTimeoutMs: 1_000 },
          },
        ],
      },
    );
    bank = new Bank(testApp, db);
    ana = await signUp(testApp.app);
  });

  afterAll(async () => {
    await testApp.close();
    await proxy.close();
    await db.drop();
  });

  it.each([
    { name: 'had been applied', lost: 'answer', applied: [100], replayed: 'true' },
    { name: 'had not been applied', lost: 'statement', applied: [], replayed: undefined },
  ] as const)(
    'is settled by a retry with the same key when it $name',
    async ({ lost, applied, replayed }) => {
      const account = await bank.open(ana);
      const key = randomUUID();
      const commitWasLost = proxy.loseNext(lost, 'COMMIT');

      const first = await bank.deposit(ana, account, 100, key);
      expect(first.status).toBe(500);
      // Proves that the test set up the case it is named after.
      expect(commitWasLost()).toBe(true);
      expect(await bank.entries(account)).toEqual(applied);

      const retry = await bank.deposit(ana, account, 100, key);
      expect(retry.status).toBe(201);
      expect(retry.headers[REPLAYED]).toBe(replayed);
      expect(retry.body).toMatchObject({ amountInCents: 100, balanceAfterInCents: 100 });
      expect(await bank.entries(account)).toEqual([100]);
      expect(await bank.balance(account)).toBe(100);

      expect((await bank.deposit(ana, account, 100, key)).text).toBe(retry.text);
      expect(await bank.entries(account)).toEqual([100]);
      expect(await bank.inconsistencies()).toEqual([]);
    },
  );
});

// The network dies without closing anything: Postgres keeps the session, its transaction and the
// locks of that transaction, and hears nothing more. The limits keep the proportions of the default.
describe('a COMMIT lost together with its connection', () => {
  let db: TestDatabase;
  let proxy: TcpProxy;
  let testApp: TestApp;
  let bank: Bank;
  let ana: SignedUpUser;

  beforeAll(async () => {
    db = await createTestDatabase();
    proxy = await startTcpProxy(db.url);
    testApp = await createTestApp(
      { databaseUrl: proxy.url, rateLimit: NO_RATE_LIMIT },
      {
        overrides: [
          {
            token: DATABASE_LIMITS,
            value: {
              ...DEFAULT_DATABASE_LIMITS,
              transactionTimeoutMs: 3_000,
              statementTimeoutMs: 2_700,
              queryTimeoutMs: 3_000,
            },
          },
        ],
      },
    );
    await testApp.app.listen(0);
    bank = new Bank(testApp, db);
    ana = await signUp(testApp.app);
  });

  afterAll(async () => {
    await testApp.close();
    await proxy.close();
    await db.drop();
  });

  it('releases the account and the key, so the retry and other requests go through', async () => {
    const account = await bank.open(ana);
    const key = randomUUID();
    const commitWasLost = proxy.loseNext('statement', 'COMMIT', 'unnoticed');

    const first = await bank.deposit(ana, account, 100, key);
    expect(first.status).toBe(500);
    expect(commitWasLost()).toBe(true);

    const [retry, other] = await Promise.all([
      bank.deposit(ana, account, 100, key),
      bank.deposit(ana, account, 7),
    ]);
    expect([retry.status, other.status]).toEqual([201, 201]);
    expect(retry.headers[REPLAYED]).toBeUndefined();
    expect((await bank.entries(account)).sort((a, b) => a - b)).toEqual([7, 100]);
    expect(await bank.balance(account)).toBe(107);

    expectReplayOf(retry, await bank.deposit(ana, account, 100, key));
    expect(await bank.inconsistencies()).toEqual([]);
  });
});

describe('a request that waited too long', () => {
  let db: TestDatabase;
  let testApp: TestApp;
  let bank: Bank;
  let ana: SignedUpUser;

  beforeAll(async () => {
    db = await createTestDatabase();
    testApp = await createTestApp(
      { databaseUrl: db.url, rateLimit: NO_RATE_LIMIT },
      {
        overrides: [
          {
            token: DATABASE_LIMITS,
            value: {
              ...DEFAULT_DATABASE_LIMITS,
              transactionMaxWaitMs: 500,
              statementTimeoutMs: 700,
            },
          },
        ],
      },
    );
    await testApp.app.listen(0);
    bank = new Bank(testApp, db);
    ana = await signUp(testApp.app);
  });

  afterAll(async () => {
    await testApp.close();
    await db.drop();
  });

  const expectBusy = (res: Response): void => {
    expect(res.status).toBe(503);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.headers['retry-after']).toMatch(/^[1-9]\d*$/);
    expect(res.body).toEqual({
      type: 'about:blank',
      title: 'Service Unavailable',
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      detail: 'The service is temporarily unavailable, try again later',
      requestId: res.headers['x-request-id'],
    });
  };
  /** The log line of the request, where the operator finds the reason the client is not told. */
  const logged = (res: Response): string | undefined =>
    testApp
      .logLines()
      .find(
        (line) => line.includes('"level":50') && line.includes(String(res.headers['x-request-id'])),
      );

  it('for a locked account gets 503, and the retry with its key does the work once', async () => {
    const account = await bank.open(ana);
    const key = randomUUID();
    const release = await holdAccount(db, account);

    const refused = await bank.deposit(ana, account, 100, key);
    expectBusy(refused);
    expect(logged(refused)).toContain('57014');
    expect(await bank.entries(account)).toEqual([]);

    await release();
    const retry = await bank.deposit(ana, account, 100, key);
    expect(retry.status).toBe(201);
    expect(retry.headers[REPLAYED]).toBeUndefined();
    expect(await bank.entries(account)).toEqual([100]);
  });

  it('for a connection of the pool gets 503 as well', async () => {
    const account = await bank.open(ana);
    const key = randomUUID();
    const holding = gate();
    const started = Array.from({ length: 10 }, gate);
    const units = started.map((unit) =>
      testApp.app.get(UnitOfWork).run(async () => {
        unit.open();
        await holding.closed;
      }),
    );
    await Promise.all(started.map(({ closed }) => closed));

    const refused = await bank.deposit(ana, account, 100, key);
    holding.open();
    await Promise.all(units);

    expectBusy(refused);
    expect(logged(refused)).toContain('P2028');
    expect((await bank.deposit(ana, account, 100, key)).status).toBe(201);
    expect(await bank.entries(account)).toEqual([100]);
  });
});
