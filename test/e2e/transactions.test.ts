import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccountRepository } from '../../src/modules/accounts/contract.js';
import { UnitOfWork } from '../../src/shared/application/unit-of-work.js';
import { type SignedUpUser, signUp } from '../support/auth.js';
import { Bank, NO_RATE_LIMIT } from '../support/bank.js';
import { type TestApp, createTestApp } from '../support/create-test-app.js';
import { gate } from '../support/locks.js';
import { type TestDatabase, createTestDatabase } from '../support/postgres.js';

const UUID = expect.stringMatching(/^[0-9a-f-]{36}$/) as string;
const INSTANT = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/) as string;

interface MovementBody {
  transactionId: string;
  createdAt: string;
}

interface StatementBody {
  items: {
    entryId: string;
    transactionId: string;
    amountInCents: number;
    balanceAfterInCents: number;
  }[];
  nextCursor: string | null;
}

describe('transactions', () => {
  let db: TestDatabase;
  let testApp: TestApp;
  let bank: Bank;
  let ana: SignedUpUser;
  let bruno: SignedUpUser;

  const withoutRequestId = (body: unknown): object => ({ ...(body as object), requestId: '' });

  beforeAll(async () => {
    db = await createTestDatabase();
    testApp = await createTestApp({ databaseUrl: db.url, rateLimit: NO_RATE_LIMIT });
    bank = new Bank(testApp, db);
    ana = await signUp(testApp.app);
    bruno = await signUp(testApp.app);
  });

  afterAll(async () => {
    await testApp.close();
    await db.drop();
  });

  describe('movements', () => {
    it('deposits', async () => {
      const account = await bank.open(ana, 100);
      const res = await bank.deposit(ana, account, 250);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        transactionId: UUID,
        type: 'deposit',
        accountId: account,
        amountInCents: 250,
        balanceAfterInCents: 350,
        counterpartyAccountId: null,
        createdAt: INSTANT,
      });
      expect(await bank.balance(account)).toBe(350);
      expect(await bank.entries(account)).toEqual([100, 250]);
    });

    it('withdraws, down to zero', async () => {
      const account = await bank.open(ana, 100);
      const res = await bank.withdraw(ana, account, 100);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        transactionId: UUID,
        type: 'withdrawal',
        accountId: account,
        amountInCents: 100,
        balanceAfterInCents: 0,
        counterpartyAccountId: null,
        createdAt: INSTANT,
      });
      expect(await bank.balance(account)).toBe(0);
      expect(await bank.entries(account)).toEqual([100, -100]);
    });

    it('transfers to another user, and does not tell the sender what the receiver has', async () => {
      const from = await bank.open(ana, 1_000);
      const to = await bank.open(bruno, 7_777);
      const res = await bank.transfer(ana, from, to, 300);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        transactionId: UUID,
        type: 'transfer',
        accountId: from,
        amountInCents: 300,
        balanceAfterInCents: 700,
        counterpartyAccountId: to,
        createdAt: INSTANT,
      });
      expect(await bank.balance(from)).toBe(700);
      expect(await bank.balance(to)).toBe(8_077);
      expect(await bank.entries(from)).toEqual([1_000, -300]);
      expect(await bank.entries(to)).toEqual([7_777, 300]);
    });

    it('moves the largest amount one operation allows', async () => {
      const account = await bank.open(ana);
      expect((await bank.deposit(ana, account, 1_000_000_000)).status).toBe(201);
      expect(await bank.balance(account)).toBe(1_000_000_000);
    });

    it('accepts ids in uppercase and answers with the stored spelling', async () => {
      const from = await bank.open(ana, 100);
      const to = await bank.open(bruno);
      const res = await bank.transfer(ana, from.toUpperCase(), to.toUpperCase(), 40);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ accountId: from, counterpartyAccountId: to });
    });
  });

  describe('refusals leave every balance and the ledger unchanged', () => {
    // v1: a negative transfer took money from the receiver.
    const BAD_AMOUNTS = ['10.5', '"100"', '0', '-1', '-100', '1e21', '1000000001', 'null', 'true'];

    it.each(BAD_AMOUNTS)('answers 400 for an amount of %s on every route', async (amount) => {
      const from = await bank.open(ana, 500);
      const to = await bank.open(bruno, 500);
      const amountOnly = `{"amountInCents":${amount}}`;
      const transfer = `{"destinationAccountId":"${to}","amountInCents":${amount}}`;

      for (const res of [
        await bank.post(ana, from, 'deposits', amountOnly),
        await bank.post(ana, from, 'withdrawals', amountOnly),
        await bank.post(ana, from, 'transfers', transfer),
      ]) {
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({
          code: 'VALIDATION_FAILED',
          errors: expect.arrayContaining([
            expect.objectContaining({ path: 'amountInCents' }),
          ]) as unknown[],
        });
      }
      expect([await bank.entries(from), await bank.entries(to)]).toEqual([[500], [500]]);
      expect([await bank.balance(from), await bank.balance(to)]).toEqual([500, 500]);
    });

    it('answers 400 for a missing amount, an unknown field and a malformed id', async () => {
      const account = await bank.open(ana, 500);
      for (const res of [
        await bank.post(ana, account, 'deposits', {}),
        await bank.post(ana, account, 'deposits', { amountInCents: 1, fee: 1 }),
        await bank.post(ana, account, 'transfers', { amountInCents: 1 }),
        await bank.transfer(ana, account, 'not-a-uuid', 1),
        await bank.deposit(ana, 'not-a-uuid', 1),
        await bank.get(ana, 'not-a-uuid/statement'),
      ]) {
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
      }
      expect(await bank.entries(account)).toEqual([500]);
    });

    it('answers 422 for more than the balance', async () => {
      const from = await bank.open(ana, 500);
      const to = await bank.open(bruno, 500);
      for (const res of [
        await bank.withdraw(ana, from, 501),
        await bank.transfer(ana, from, to, 501),
      ]) {
        expect(res.status).toBe(422);
        expect(res.body).toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
      }
      expect([await bank.entries(from), await bank.entries(to)]).toEqual([[500], [500]]);
      expect([await bank.balance(from), await bank.balance(to)]).toEqual([500, 500]);
    });

    it('answers 422 for a transfer to the same account, however its id is spelled', async () => {
      const account = await bank.open(ana, 500);
      for (const id of [account, account.toUpperCase()]) {
        const res = await bank.transfer(ana, account, id, 100);
        expect(res.status).toBe(422);
        expect(res.body).toMatchObject({ code: 'SAME_ACCOUNT_TRANSFER' });
      }
      expect(await bank.entries(account)).toEqual([500]);
    });

    it('answers another user account and an unknown one with the same 404', async () => {
      const mine = await bank.open(ana, 500);
      const theirs = await bank.open(bruno, 500);
      const attempts = (id: string) => [
        bank.deposit(ana, id, 1),
        bank.withdraw(ana, id, 1),
        bank.transfer(ana, id, mine, 1),
        bank.get(ana, `${id}/statement`),
      ];

      const other = await Promise.all(attempts(theirs));
      const unknown = await Promise.all(attempts(randomUUID()));

      for (const [index, res] of other.entries()) {
        expect(res.status).toBe(404);
        expect(res.body).toMatchObject({ code: 'ACCOUNT_NOT_FOUND' });
        expect(withoutRequestId(res.body)).toEqual(withoutRequestId(unknown[index]?.body));
      }
      expect([await bank.entries(mine), await bank.entries(theirs)]).toEqual([[500], [500]]);
      expect([await bank.balance(mine), await bank.balance(theirs)]).toEqual([500, 500]);
    });

    it('answers 404 for a destination that does not exist', async () => {
      const from = await bank.open(ana, 500);
      const res = await bank.transfer(ana, from, randomUUID(), 100);
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ code: 'ACCOUNT_NOT_FOUND' });
      expect(await bank.entries(from)).toEqual([500]);
      expect(await bank.balance(from)).toBe(500);
    });

    it('answers 422 for a closed account on either side', async () => {
      const open = await bank.open(ana, 500);
      const closed = await bank.open(ana);
      await db.query(
        `UPDATE accounts SET status = 'closed', closed_at = now() WHERE id = '${closed}'`,
      );
      for (const [res, code] of [
        [await bank.deposit(ana, closed, 1), 'ACCOUNT_CLOSED'],
        [await bank.withdraw(ana, closed, 1), 'ACCOUNT_CLOSED'],
        [await bank.transfer(ana, closed, open, 1), 'ACCOUNT_CLOSED'],
        [await bank.transfer(ana, open, closed, 1), 'DESTINATION_ACCOUNT_CLOSED'],
      ] as const) {
        expect(res.status).toBe(422);
        expect(res.body).toMatchObject({ code });
      }
      expect(await bank.balance(open)).toBe(500);
    });

    it('answers 404, not 500, when the token belongs to a user that no longer exists', async () => {
      const gone = await signUp(testApp.app);
      const theirs = await bank.open(bruno, 500);
      await db.query(`DELETE FROM users WHERE id = '${gone.userId}'`);
      for (const res of [
        await bank.deposit(gone, theirs, 1),
        await bank.withdraw(gone, theirs, 1),
        await bank.transfer(gone, theirs, randomUUID(), 1),
        await bank.get(gone, `${theirs}/statement`),
      ]) {
        expect(res.status).toBe(404);
        expect(res.body).toMatchObject({ code: 'ACCOUNT_NOT_FOUND' });
      }
    });

    it('does not make a stranger wait for, or hold, a row that someone else is using', async () => {
      const theirs = await bank.open(bruno, 500);
      const mine = await bank.open(ana, 500);
      const holding = gate();
      const held = gate();
      const holder = testApp.app.get(UnitOfWork).run(async () => {
        await testApp.app.get(AccountRepository).lockByIds([theirs]);
        held.open();
        await holding.closed;
      });
      await held.closed;

      // Any lock on `theirs` would block here until the holder lets go.
      const outcome = await Promise.race([
        Promise.all([
          bank.deposit(ana, theirs, 1),
          bank.withdraw(ana, theirs, 1),
          bank.transfer(ana, theirs, mine, 1),
        ]).then((responses) => responses.map(({ status }) => status)),
        new Promise((resolve) => setTimeout(resolve, 3_000, 'still waiting')),
      ]);

      holding.open();
      await holder;
      expect(outcome).toEqual([404, 404, 404]);
    });
  });

  describe('a failure in the middle of a transfer', () => {
    // v1: the sender had already paid when the receiver's save failed, and the money was gone.
    it.each([
      ['the receiver cannot be saved', 'BEFORE UPDATE ON accounts', 'NEW.id'],
      [
        'the entry of the receiver cannot be written',
        'BEFORE INSERT ON ledger_entries',
        'NEW.account_id',
      ],
    ])('changes nothing when %s, and can be retried with its key', async (_name, event, column) => {
      const from = await bank.open(ana, 1_000);
      const to = await bank.open(bruno, 50);
      const key = randomUUID();
      const count = async () => (await db.query('SELECT id FROM transactions')).length;
      const before = await count();
      await db.query(`
        CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS
          $$ BEGIN RAISE EXCEPTION 'receiver refused'; END $$;
        CREATE TRIGGER refuse_receiver ${event}
          FOR EACH ROW WHEN (${column} = '${to}') EXECUTE FUNCTION refuse();
      `);

      try {
        const res = await bank.transfer(ana, from, to, 300, key);
        expect(res.status).toBe(500);
        expect(res.body).toMatchObject({ code: 'INTERNAL_ERROR', detail: 'Unexpected error' });
        expect(testApp.logLines().join('\n')).toContain('receiver refused');
      } finally {
        await db.query('DROP FUNCTION refuse CASCADE');
      }

      expect([await bank.balance(from), await bank.balance(to)]).toEqual([1_000, 50]);
      expect([await bank.entries(from), await bank.entries(to)]).toEqual([[1_000], [50]]);
      expect(await count()).toBe(before);

      const retry = await bank.transfer(ana, from, to, 300, key);
      expect(retry.status).toBe(201);
      expect(retry.headers['idempotency-replayed']).toBeUndefined();
      expect([await bank.balance(from), await bank.balance(to)]).toEqual([700, 350]);
    });
  });

  describe('statement', () => {
    const read = async (account: string, query = '', user = ana): Promise<StatementBody> =>
      (await bank.get(user, `${account}/statement${query}`).expect(200)).body as StatementBody;
    const amounts = (page: StatementBody): number[] =>
      page.items.map(({ amountInCents }) => amountInCents);

    it('shows each side of a transfer its own direction, balance and counterparty', async () => {
      const from = await bank.open(ana, 1_000);
      const to = await bank.open(bruno, 50);
      const { transactionId, createdAt } = (await bank.transfer(ana, from, to, 300))
        .body as MovementBody;
      await bank.withdraw(ana, from, 200).expect(201);
      const common = { entryId: UUID, createdAt: INSTANT };
      const alone = { transactionId: UUID, counterpartyAccountId: null };

      expect(await read(from)).toEqual({
        items: [
          {
            ...common,
            ...alone,
            type: 'withdrawal',
            direction: 'debit',
            amountInCents: 200,
            balanceAfterInCents: 500,
          },
          {
            entryId: UUID,
            transactionId,
            type: 'transfer',
            direction: 'debit',
            amountInCents: 300,
            balanceAfterInCents: 700,
            counterpartyAccountId: to,
            createdAt,
          },
          {
            ...common,
            ...alone,
            type: 'deposit',
            direction: 'credit',
            amountInCents: 1_000,
            balanceAfterInCents: 1_000,
          },
        ],
        nextCursor: null,
      });
      expect((await read(to, '', bruno)).items[0]).toEqual({
        entryId: UUID,
        transactionId,
        type: 'transfer',
        direction: 'credit',
        amountInCents: 300,
        balanceAfterInCents: 350,
        counterpartyAccountId: from,
        createdAt,
      });
    });

    it('is empty for a new account, and still there after the account is closed', async () => {
      const account = await bank.open(ana);
      expect(await read(account)).toEqual({ items: [], nextCursor: null });
      await bank.deposit(ana, account, 5).expect(201);
      await bank.withdraw(ana, account, 5).expect(201);
      await db.query(
        `UPDATE accounts SET status = 'closed', closed_at = now() WHERE id = '${account}'`,
      );
      expect((await read(account)).items).toHaveLength(2);
    });

    it('pages without a gap or a repeat, even while new entries arrive', async () => {
      const account = await bank.open(ana);
      // Entries of another account in between: a page is not a range of consecutive positions.
      const other = await bank.open(bruno);
      for (let cents = 1; cents <= 7; cents += 1) {
        await bank.deposit(ana, account, cents).expect(201);
        await bank.deposit(bruno, other, 99).expect(201);
      }

      const first = await read(account, '?limit=3');
      await bank.deposit(ana, account, 8).expect(201);
      const second = await read(account, `?limit=3&cursor=${String(first.nextCursor)}`);
      const third = await read(account, `?limit=3&cursor=${String(second.nextCursor)}`);

      expect([first, second, third].map(amounts)).toEqual([[7, 6, 5], [4, 3, 2], [1]]);
      expect(third.nextCursor).toBeNull();
    });

    it('has no next page when the last one is exactly full', async () => {
      const account = await bank.open(ana);
      for (const cents of [1, 2, 3, 4]) await bank.deposit(ana, account, cents).expect(201);
      const first = await read(account, '?limit=2');
      const second = await read(account, `?limit=2&cursor=${String(first.nextCursor)}`);
      expect([first, second].map(amounts)).toEqual([
        [4, 3],
        [2, 1],
      ]);
      expect(second.nextCursor).toBeNull();
    });

    it('returns 20 entries by default', async () => {
      const account = await bank.open(ana);
      for (let i = 0; i < 21; i += 1) await bank.deposit(ana, account, 1).expect(201);
      const page = await read(account);
      expect(page.items).toHaveLength(20);
      expect(page.nextCursor).not.toBeNull();
      expect((await read(account, '?limit=100')).items).toHaveLength(21);
    });

    it.each([
      'limit=0',
      'limit=101',
      'limit=abc',
      'limit=1&limit=2',
      'cursor=garbage!',
      'cursor=',
      `cursor=${Buffer.from('abc').toString('base64url')}`,
      `cursor=${Buffer.from('-5').toString('base64url')}`,
      `cursor=${Buffer.from('9223372036854775808').toString('base64url')}`,
      `cursor=${Buffer.from('9'.repeat(30)).toString('base64url')}`,
      'offset=10',
    ])('answers 400 for ?%s', async (query) => {
      const account = await bank.open(ana, 1);
      const res = await bank.get(ana, `${account}/statement?${query}`);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    });
  });

  it('documents limit as the integer that clients send', async () => {
    const res = await request(testApp.app.getHttpServer()).get('/docs-json').expect(200);
    const { paths } = res.body as { paths: Record<string, { get: { parameters: object[] } }> };
    const limit = paths['/v1/accounts/{id}/statement']?.get.parameters.find(
      (parameter) => (parameter as { name: string }).name === 'limit',
    );
    const description = 'Entries per page';
    // Compared whole: a pattern for text next to the integer would contradict it.
    expect(limit).toEqual({
      name: 'limit',
      in: 'query',
      required: false,
      description,
      schema: { type: 'integer', minimum: 1, maximum: 100, default: 20, description },
    });
  });

  it.each([
    ['deposits', 'deposit'],
    ['withdrawals', 'withdrawal'],
    ['transfers', 'transfer'],
  ])('documents what %s answers with its own type and an example', async (route, type) => {
    const res = await request(testApp.app.getHttpServer()).get('/docs-json').expect(200);
    const { paths } = res.body as { paths: Record<string, { post: { responses: object } }> };
    const example = {
      type,
      amountInCents: 2_500,
      balanceAfterInCents: 7_500,
      // Only a transfer has another side.
      counterpartyAccountId: type === 'transfer' ? (expect.any(String) as string) : null,
    };

    expect(paths[`/v1/accounts/{id}/${route}`]?.post.responses).toMatchObject({
      201: {
        content: {
          'application/json': {
            schema: { properties: { type: { enum: [type] } }, example },
          },
        },
      },
    });
  });

  describe('the ledger in the database', () => {
    it.each([
      'UPDATE ledger_entries SET amount_cents = 1',
      'DELETE FROM ledger_entries',
      'TRUNCATE ledger_entries',
      "UPDATE transactions SET type = 'deposit'",
      'DELETE FROM transactions',
      'TRUNCATE transactions CASCADE',
      'TRUNCATE accounts CASCADE',
    ])('refuses %s', async (sql) => {
      const account = await bank.open(ana, 10);
      await expect(db.query(sql)).rejects.toThrow(/append-only/);
      expect(await bank.entries(account)).toEqual([10]);
    });

    it('does not let an account with history be deleted', async () => {
      const account = await bank.open(ana, 10);
      await expect(db.query(`DELETE FROM accounts WHERE id = '${account}'`)).rejects.toThrow(
        /ledger_entries_account_id_fkey|transactions_destination_account_id_fkey/,
      );
    });

    it('refuses an entry that breaks a rule of the ledger', async () => {
      const account = await bank.open(ana, 10);
      const [row] = await db.query(
        `SELECT transaction_id AS id FROM ledger_entries WHERE account_id = '${account}'`,
      );
      const insert = (direction: string, amount: number, after: number): Promise<unknown> =>
        db.query(
          `INSERT INTO ledger_entries
             (id, transaction_id, account_id, direction, amount_cents, balance_after_cents)
           VALUES ('${randomUUID()}', '${String(row?.['id'])}', '${account}',
             '${direction}', ${String(amount)}, ${String(after)})`,
        );
      await expect(insert('debit', 0, 10)).rejects.toThrow(/ledger_entries_amount_positive/);
      await expect(insert('debit', -5, 15)).rejects.toThrow(/ledger_entries_amount_positive/);
      await expect(insert('debit', 11, -1)).rejects.toThrow(/ledger_entries_balance_in_range/);
      // One entry per side of a transaction.
      await expect(insert('credit', 10, 20)).rejects.toThrow(/transaction_id_direction_key/);
    });

    it('refuses a transaction whose accounts do not match its type', async () => {
      const a = `'${await bank.open(ana)}'`;
      const b = `'${await bank.open(bruno)}'`;
      const insert = (type: string, source: string, destination: string): Promise<unknown> =>
        db.query(
          `INSERT INTO transactions (id, type, source_account_id, destination_account_id, created_at)
           VALUES ('${randomUUID()}', '${type}', ${source}, ${destination}, now())`,
        );
      for (const [type, source, destination] of [
        ['transfer', a, a],
        ['transfer', a, 'NULL'],
        ['transfer', 'NULL', b],
        ['deposit', a, b],
        ['deposit', 'NULL', 'NULL'],
        ['withdrawal', a, b],
        ['withdrawal', 'NULL', 'NULL'],
      ] as const) {
        await expect(insert(type, source, destination)).rejects.toThrow(
          /transactions_accounts_match_type/,
        );
      }
    });
  });
});
