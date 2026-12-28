import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Account, AccountRepository } from '../../src/modules/accounts/contract.js';
import { UnitOfWork } from '../../src/shared/application/unit-of-work.js';
import { Money } from '../../src/shared/domain/money.js';
import { signUp } from '../support/auth.js';
import { type TestApp, createTestApp } from '../support/create-test-app.js';
import { type TestDatabase, createTestDatabase } from '../support/postgres.js';

const MAX = 9_007_199_254_740_991n;
const NO_RATE_LIMIT = { limit: 10_000, ttlSeconds: 60, authLimit: 10_000 };

interface AccountBody {
  id: string;
  status: string;
  balanceInCents: number;
  createdAt: string;
  closedAt: string | null;
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('accounts', () => {
  let db: TestDatabase;
  let testApp: TestApp;
  let ana: { accessToken: string; userId: string };
  let bruno: { accessToken: string; userId: string };

  const http = () => request(testApp.app.getHttpServer());
  const as = (user: { accessToken: string }) => ({ Authorization: `Bearer ${user.accessToken}` });
  const open = async (user = ana): Promise<AccountBody> =>
    (await http().post('/v1/accounts').set(as(user)).expect(201)).body as AccountBody;
  const setBalance = (id: string, cents: bigint): Promise<unknown> =>
    db.query(`UPDATE accounts SET balance_cents = ${String(cents)} WHERE id = '${id}'`);
  const withoutRequestId = (body: object): object =>
    Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'requestId'));

  beforeAll(async () => {
    db = await createTestDatabase();
    testApp = await createTestApp({ databaseUrl: db.url, rateLimit: NO_RATE_LIMIT });
    ana = await signUp(testApp.app);
    bruno = await signUp(testApp.app);
  });

  afterAll(async () => {
    await testApp.close();
    await db.drop();
  });

  describe('open', () => {
    it('creates an empty open account for the caller', async () => {
      const res = await http().post('/v1/accounts').set(as(ana));

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
        status: 'open',
        balanceInCents: 0,
        createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/) as string,
        closedAt: null,
      });
      const [row] = await db.query(
        `SELECT owner_id FROM accounts WHERE id = '${(res.body as AccountBody).id}'`,
      );
      expect(row?.['owner_id']).toBe(ana.userId);
    });

    it('needs a token', async () => {
      const res = await http().post('/v1/accounts');
      expect(res.status).toBe(401);
      expect(res.body).toMatchObject({ code: 'INVALID_ACCESS_TOKEN' });
    });
  });

  describe('list', () => {
    it('returns only the accounts of the caller', async () => {
      const user = await signUp(testApp.app);
      const mine = [await open(user), await open(user)];
      await open(bruno);

      const res = await http().get('/v1/accounts').set(as(user));

      expect(res.status).toBe(200);
      expect((res.body as AccountBody[]).map(({ id }) => id).sort()).toEqual(
        mine.map(({ id }) => id).sort(),
      );
    });

    it('orders by creation time, then by id, whatever order the rows were written in', async () => {
      const user = await signUp(testApp.app);
      const same = '2026-03-01T10:00:00.000Z';
      const ids = ['aaaaaaaa-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000001'];
      const early = 'cccccccc-0000-4000-8000-000000000001';
      const row = (id: string, at: string): string =>
        `('${id}', '${user.userId}', 'open', 0, '${at}')`;
      // The latest id is inserted first, the earliest account last: insertion order must not leak.
      await db.query(
        `INSERT INTO accounts (id, owner_id, status, balance_cents, created_at) VALUES
         ${row(ids[1] ?? '', same)}, ${row(ids[0] ?? '', same)}, ${row(early, '2026-02-01T10:00:00.000Z')}`,
      );

      const res = await http().get('/v1/accounts').set(as(user));

      expect((res.body as AccountBody[]).map(({ id }) => id)).toEqual([early, ...ids]);
    });

    it('returns an empty list for a user without accounts', async () => {
      const user = await signUp(testApp.app);
      const res = await http().get('/v1/accounts').set(as(user));
      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });
  });

  describe('get', () => {
    it('returns the account of the caller', async () => {
      const created = await open();
      const res = await http().get(`/v1/accounts/${created.id}`).set(as(ana));
      expect(res.status).toBe(200);
      expect(res.body).toEqual(created);
    });

    it('answers another user account and an unknown id with the same 404', async () => {
      const bruno_ = await open(bruno);

      const other = await http().get(`/v1/accounts/${bruno_.id}`).set(as(ana));
      const unknown = await http().get(`/v1/accounts/${randomUUID()}`).set(as(ana));

      expect(other.status).toBe(404);
      expect(other.body).toMatchObject({ status: 404, code: 'ACCOUNT_NOT_FOUND' });
      expect(unknown.status).toBe(404);
      expect(withoutRequestId(other.body as object)).toEqual(
        withoutRequestId(unknown.body as object),
      );
    });

    it('answers 400 for a malformed id, on every route that takes one', async () => {
      for (const res of [
        await http().get('/v1/accounts/not-a-uuid').set(as(ana)),
        await http().post('/v1/accounts/not-a-uuid/close').set(as(ana)),
      ]) {
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
      }
    });

    it('returns the largest balance exactly, as a JSON number', async () => {
      const created = await open();
      await setBalance(created.id, MAX);

      const one = await http().get(`/v1/accounts/${created.id}`).set(as(ana));
      const all = await http().get('/v1/accounts').set(as(ana));

      expect((one.body as AccountBody).balanceInCents).toBe(Number.MAX_SAFE_INTEGER);
      expect(one.text).toContain('"balanceInCents":9007199254740991');
      const listed = (all.body as AccountBody[]).find(({ id }) => id === created.id);
      expect(listed?.balanceInCents).toBe(Number.MAX_SAFE_INTEGER);
    });
  });

  describe('close', () => {
    it('closes an empty account and records when', async () => {
      const created = await open();

      const res = await http().post(`/v1/accounts/${created.id}/close`).set(as(ana));

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: created.id, status: 'closed', balanceInCents: 0 });
      expect((res.body as AccountBody).closedAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
      const again = await http().get(`/v1/accounts/${created.id}`).set(as(ana));
      expect(again.body).toEqual(res.body);
    });

    it('refuses an account that holds money', async () => {
      const created = await open();
      await setBalance(created.id, 1n);

      const res = await http().post(`/v1/accounts/${created.id}/close`).set(as(ana));

      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({ code: 'ACCOUNT_NOT_EMPTY' });
      const [row] = await db.query(`SELECT status FROM accounts WHERE id = '${created.id}'`);
      expect(row?.['status']).toBe('open');
    });

    it('refuses an account that is already closed', async () => {
      const created = await open();
      await http().post(`/v1/accounts/${created.id}/close`).set(as(ana)).expect(200);

      const res = await http().post(`/v1/accounts/${created.id}/close`).set(as(ana));

      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({ code: 'ACCOUNT_CLOSED' });
    });

    it('answers 404 for another user account and leaves it open', async () => {
      const bruno_ = await open(bruno);
      const unknown = await http().post(`/v1/accounts/${randomUUID()}/close`).set(as(ana));

      const res = await http().post(`/v1/accounts/${bruno_.id}/close`).set(as(ana));

      expect(res.status).toBe(404);
      expect(withoutRequestId(res.body as object)).toEqual(
        withoutRequestId(unknown.body as object),
      );
      const [row] = await db.query(`SELECT status FROM accounts WHERE id = '${bruno_.id}'`);
      expect(row?.['status']).toBe('open');
    });
  });

  describe('database constraints', () => {
    const insert = (columns: string): Promise<unknown> =>
      db.query(
        `INSERT INTO accounts (id, owner_id, status, balance_cents, created_at, closed_at)
         VALUES ('${randomUUID()}', '${ana.userId}', ${columns})`,
      );

    it('refuses a negative balance written by raw SQL', async () => {
      const created = await open();
      await expect(
        db.query(`UPDATE accounts SET balance_cents = -1 WHERE id = '${created.id}'`),
      ).rejects.toThrow(/accounts_balance_in_range/);
    });

    it('refuses a balance above the maximum', async () => {
      await expect(insert(`'open', ${String(MAX + 1n)}, now(), NULL`)).rejects.toThrow(
        /accounts_balance_in_range/,
      );
    });

    it('accepts the largest balance', async () => {
      await expect(insert(`'open', ${String(MAX)}, now(), NULL`)).resolves.toBeDefined();
    });

    it('refuses a closed account that still holds money, or an open one with a closing time', async () => {
      await expect(insert(`'closed', 1, now(), now()`)).rejects.toThrow(
        /accounts_status_consistent/,
      );
      await expect(insert(`'closed', 0, now(), NULL`)).rejects.toThrow(
        /accounts_status_consistent/,
      );
      await expect(insert(`'open', 0, now(), now()`)).rejects.toThrow(/accounts_status_consistent/);
    });

    it('does not let a user be deleted while they own an account', async () => {
      const user = await signUp(testApp.app);
      await open(user);
      await expect(db.query(`DELETE FROM users WHERE id = '${user.userId}'`)).rejects.toThrow(
        /accounts_owner_id_fkey/,
      );
    });
  });

  describe('locking', () => {
    let accounts: AccountRepository;
    let uow: UnitOfWork;

    beforeAll(() => {
      accounts = testApp.app.get(AccountRepository);
      uow = testApp.app.get(UnitOfWork);
    });

    const create = async (): Promise<string> => {
      const account = Account.open({ id: randomUUID(), ownerId: ana.userId, now: new Date() });
      await accounts.add(account);
      return account.snapshot().id;
    };

    /** Resolves once some statement of this database is blocked waiting for a lock. */
    const waitUntilSomeoneWaits = async (): Promise<void> => {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const rows = await db.query(
          `SELECT 1 FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        if (rows.length > 0) return;
        await pause(25);
      }
      throw new Error('Nobody ever waited for a lock');
    };

    /** A promise that stays pending until `open()` is called, to hold a unit of work still. */
    const gate = () => {
      let open!: () => void;
      const closed = new Promise<void>((resolve) => {
        open = resolve;
      });
      return { closed, open };
    };

    it('refuses lockByIds outside a unit of work', async () => {
      await expect(accounts.lockByIds([randomUUID()])).rejects.toThrow(/inside UnitOfWork\.run/);
    });

    it('returns the accounts found, once each, in ascending id order', async () => {
      const ids = [await create(), await create(), await create()];
      const missing = randomUUID();

      const locked = await uow.run(() =>
        accounts.lockByIds([ids[2] ?? '', missing, ids[0] ?? '', ids[2] ?? '', ids[1] ?? '']),
      );

      expect(locked.map((account) => account.snapshot().id)).toEqual([...ids].sort());
      expect(await uow.run(() => accounts.lockByIds([]))).toEqual([]);
    });

    it('makes a second unit wait for the first, and then show what the first committed', async () => {
      const id = await create();
      const holding = gate();
      const locked = gate();

      const first = uow.run(async () => {
        const [account] = await accounts.lockByIds([id]);
        locked.open();
        await holding.closed;
        account?.credit(Money.ofCents(700n));
        if (account) await accounts.save(account);
      });
      await locked.closed;

      let secondDone = false;
      const second = uow.run(async () => {
        const [account] = await accounts.lockByIds([id]);
        secondDone = true;
        return account?.snapshot().balanceCents;
      });
      await waitUntilSomeoneWaits();
      expect(secondDone).toBe(false);

      holding.open();
      await first;
      await expect(second).resolves.toBe(700n);
    });

    it('cannot close an account and let money in at the same time', async () => {
      const created = await open();
      const id = created.id;
      const holding = gate();
      const locked = gate();

      // Stands in for a deposit (Task 6): it locks the row, takes its time, credits and commits.
      const deposit = uow.run(async () => {
        const [account] = await accounts.lockByIds([id]);
        locked.open();
        await holding.closed;
        account?.credit(Money.ofCents(500n));
        if (account) await accounts.save(account);
      });
      await locked.closed;

      const closing = http()
        .post(`/v1/accounts/${id}/close`)
        .set(as(ana))
        .then((res) => res);
      await waitUntilSomeoneWaits();
      holding.open();
      await deposit;
      const res = await closing;

      // The close waited, saw the 500 cents the deposit committed, and refused.
      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({ code: 'ACCOUNT_NOT_EMPTY' });
      const [row] = await db.query(
        `SELECT status, balance_cents, closed_at FROM accounts WHERE id = '${id}'`,
      );
      expect(row).toEqual({ status: 'open', balance_cents: '500', closed_at: null });
    });
  });

  describe('save', () => {
    it('fails loudly when the row does not exist', async () => {
      const accounts = testApp.app.get(AccountRepository);
      const ghost = Account.open({ id: randomUUID(), ownerId: ana.userId, now: new Date() });
      await expect(accounts.save(ghost)).rejects.toThrow(/does not exist/);
    });

    it('writes status, balance and closing time, and nothing else', async () => {
      const accounts = testApp.app.get(AccountRepository);
      const created = await open();
      const account = await accounts.findById(created.id);
      account?.credit(Money.ofCents(40n));
      if (account) await accounts.save(account);

      const [row] = await db.query(
        `SELECT owner_id, balance_cents, created_at FROM accounts WHERE id = '${created.id}'`,
      );
      expect(row).toMatchObject({ owner_id: ana.userId, balance_cents: '40' });
      expect((row?.['created_at'] as Date).toISOString()).toBe(created.createdAt);
    });
  });

  // Last: it drops a constraint to plant a row that no code path can produce.
  describe('a stored row that breaks an invariant', () => {
    it('answers 500 with a generic body, not a client error', async () => {
      const id = randomUUID();
      await db.query('ALTER TABLE accounts DROP CONSTRAINT accounts_status_consistent');
      await db.query(
        `INSERT INTO accounts (id, owner_id, status, balance_cents, created_at, closed_at)
         VALUES ('${id}', '${ana.userId}', 'closed', 5, now(), now())`,
      );

      const res = await http().get(`/v1/accounts/${id}`).set(as(ana));

      expect(res.status).toBe(500);
      expect(res.body).toMatchObject({ code: 'INTERNAL_ERROR', detail: 'Unexpected error' });
      expect(JSON.stringify(res.body)).not.toContain(id);
    });
  });
});
