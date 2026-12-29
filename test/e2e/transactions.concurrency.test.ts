import type { Response } from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type SignedUpUser, signUp } from '../support/auth.js';
import { Bank, NO_RATE_LIMIT } from '../support/bank.js';
import { type TestApp, createTestApp } from '../support/create-test-app.js';
import { holdAccount, untilWaiting } from '../support/locks.js';
import { type TestDatabase, createTestDatabase } from '../support/postgres.js';

/** The pool has 10 connections, so this many requests cannot all have one. */
const MORE_THAN_THE_POOL = 40;

const times = <T>(count: number, make: (index: number) => PromiseLike<T>): Promise<T[]> =>
  Promise.all(Array.from({ length: count }, (_, index) => make(index)));
const statuses = (responses: Response[]): Record<number, number> => {
  const counts: Record<number, number> = {};
  for (const { status } of responses) counts[status] = (counts[status] ?? 0) + 1;
  return counts;
};

/** Mulberry32: the same seed gives the same run, so a failure can be repeated. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

describe('money under concurrency', () => {
  let db: TestDatabase;
  let testApp: TestApp;
  let bank: Bank;
  let ana: SignedUpUser;
  let bruno: SignedUpUser;

  beforeAll(async () => {
    db = await createTestDatabase();
    testApp = await createTestApp({ databaseUrl: db.url, rateLimit: NO_RATE_LIMIT });
    // Listening before the first request: otherwise supertest opens and closes the server itself,
    // and the first response of a batch would close it for the others.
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

  // v1 lost deposits: both read the same balance and the second write erased the first.
  it('keeps every one of 20 concurrent deposits', async () => {
    const account = await bank.open(ana);
    const responses = await times(20, () => bank.deposit(ana, account, 10));

    expect(statuses(responses)).toEqual({ 201: 20 });
    expect(await bank.balance(account)).toBe(200);
    // Each deposit saw the balance of the one before it.
    const seen = responses.map(
      (res) => (res.body as { balanceAfterInCents: number }).balanceAfterInCents,
    );
    expect(seen.sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => (i + 1) * 10));
  });

  // v1 paid the same balance out ten times.
  it('pays the full balance out once to 10 concurrent withdrawals', async () => {
    const account = await bank.open(ana, 5_000);
    const responses = await times(10, () => bank.withdraw(ana, account, 5_000));

    expect(statuses(responses)).toEqual({ 201: 1, 422: 9 });
    expect(await bank.balance(account)).toBe(0);
    expect(await bank.entries(account)).toEqual([5_000, -5_000]);
  });

  it('pays the full balance out once when withdrawals and transfers compete for it', async () => {
    const from = await bank.open(ana, 5_000);
    const to = await bank.open(bruno);
    const responses = await times(10, (index) =>
      index % 2 === 0 ? bank.withdraw(ana, from, 5_000) : bank.transfer(ana, from, to, 5_000),
    );
    expect(statuses(responses)).toEqual({ 201: 1, 422: 9 });
    expect(await bank.balance(from)).toBe(0);
  });

  it('completes 20 pairs of opposite transfers without a deadlock', async () => {
    const a = await bank.open(ana, 10_000);
    const b = await bank.open(bruno, 10_000);
    const responses = await times(40, (index) =>
      index % 2 === 0 ? bank.transfer(ana, a, b, 70) : bank.transfer(bruno, b, a, 30),
    );

    expect(statuses(responses)).toEqual({ 201: 40 });
    expect([await bank.balance(a), await bank.balance(b)]).toEqual([9_200, 10_800]);
  });

  it('serves more concurrent requests than the pool has connections', async () => {
    const account = await bank.open(ana);
    const responses = await times(MORE_THAN_THE_POOL, () => bank.deposit(ana, account, 1));
    expect(statuses(responses)).toEqual({ 201: MORE_THAN_THE_POOL });
    expect(await bank.balance(account)).toBe(MORE_THAN_THE_POOL);
  });

  // Both wait for the account, in a known order. Whoever comes second must see what the first did:
  // money that entered a closed account could never leave it.
  describe('a close and a transfer into the account', () => {
    const inOrder = async (
      account: string,
      first: () => PromiseLike<Response>,
      second: () => PromiseLike<Response>,
    ): Promise<[Response, Response]> => {
      const release = await holdAccount(db, account);
      const one = first().then((res) => res);
      await untilWaiting(db, 1);
      const two = second().then((res) => res);
      await untilWaiting(db, 2);
      await release();
      return [await one, await two];
    };

    it('refuses the transfer when the close came first', async () => {
      const from = await bank.open(ana, 100);
      const to = await bank.open(bruno);
      const [closed, transferred] = await inOrder(
        to,
        () => bank.close(bruno, to),
        () => bank.transfer(ana, from, to, 10),
      );

      expect(closed.status).toBe(200);
      expect(transferred.status).toBe(422);
      expect(transferred.body).toMatchObject({ code: 'DESTINATION_ACCOUNT_CLOSED' });
      expect([await bank.entries(from), await bank.entries(to)]).toEqual([[100], []]);
    });

    it('refuses the close when the transfer came first', async () => {
      const from = await bank.open(ana, 100);
      const to = await bank.open(bruno);
      const [transferred, closed] = await inOrder(
        to,
        () => bank.transfer(ana, from, to, 10),
        () => bank.close(bruno, to),
      );

      expect(transferred.status).toBe(201);
      expect(closed.status).toBe(422);
      expect(closed.body).toMatchObject({ code: 'ACCOUNT_NOT_EMPTY' });
      expect([await bank.entries(from), await bank.entries(to)]).toEqual([[100, -10], [10]]);
      // Still open: the money can leave again.
      await bank.withdraw(bruno, to, 10).expect(201);
    });
  });

  it('keeps every balance equal to its ledger over a random run of 200 operations', async () => {
    const random = seededRandom(20_261_228);
    const below = (limit: number): number => Math.floor(random() * limit);
    const accounts = [
      { user: ana, id: await bank.open(ana, 1_000) },
      { user: ana, id: await bank.open(ana) },
      { user: bruno, id: await bank.open(bruno, 1_000) },
      { user: bruno, id: await bank.open(bruno) },
    ] as const;
    let deposited = 2_000;
    let withdrawn = 0;
    const operation = async (): Promise<Response> => {
      const from = accounts[below(4)] ?? accounts[0];
      const to = accounts[below(4)] ?? accounts[0];
      const amount = 1 + below(600);
      const kind = below(3);
      if (kind === 2) return bank.transfer(from.user, from.id, to.id, amount);
      const res = await (kind === 0
        ? bank.deposit(from.user, from.id, amount)
        : bank.withdraw(from.user, from.id, amount));
      if (res.status === 201 && kind === 0) deposited += amount;
      if (res.status === 201 && kind === 1) withdrawn += amount;
      return res;
    };

    const responses: Response[] = [];
    for (let batch = 0; batch < 10; batch += 1) responses.push(...(await times(20, operation)));

    // Some are refused (no funds, same account), none breaks. `afterEach` compares the ledger.
    const counts = statuses(responses);
    expect(Object.keys(counts)).toEqual(['201', '422']);
    expect(counts[201]).toBeGreaterThan(100);
    const total = (await Promise.all(accounts.map(({ id }) => bank.balance(id)))).reduce(
      (sum, balance) => sum + balance,
      0,
    );
    expect(total).toBe(deposited - withdrawn);
  });
});
