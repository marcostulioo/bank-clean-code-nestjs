import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { SignedUpUser } from './auth.js';
import type { TestApp } from './create-test-app.js';
import type { TestDatabase } from './postgres.js';

export const NO_RATE_LIMIT = { limit: 100_000, ttlSeconds: 60, authLimit: 100_000 };

type Caller = Pick<SignedUpUser, 'accessToken'>;
type Movement = 'deposits' | 'withdrawals' | 'transfers';

/** The money routes and what they left in the database, for the tests that move money. */
export class Bank {
  constructor(
    private readonly testApp: TestApp,
    private readonly db: TestDatabase,
  ) {}

  get(user: Caller, path: string): request.Test {
    return request(this.testApp.app.getHttpServer())
      .get(`/v1/accounts/${path}`)
      .set('Authorization', `Bearer ${user.accessToken}`);
  }

  /** Any body, and any key: a new one by default, no `Idempotency-Key` header for `null`. */
  post(
    user: Caller,
    accountId: string,
    movement: Movement,
    body: object | string,
    key: string | null = randomUUID(),
  ): request.Test {
    return request(this.testApp.app.getHttpServer())
      .post(`/v1/accounts/${accountId}/${movement}`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .set('Content-Type', 'application/json')
      .set(key === null ? {} : { 'Idempotency-Key': key })
      .send(body);
  }

  deposit(
    user: Caller,
    accountId: string,
    amountInCents: unknown,
    key?: string | null,
  ): request.Test {
    return this.post(user, accountId, 'deposits', { amountInCents }, key);
  }

  withdraw(
    user: Caller,
    accountId: string,
    amountInCents: unknown,
    key?: string | null,
  ): request.Test {
    return this.post(user, accountId, 'withdrawals', { amountInCents }, key);
  }

  transfer(
    user: Caller,
    accountId: string,
    destinationAccountId: string,
    amountInCents: unknown,
    key?: string | null,
  ): request.Test {
    return this.post(user, accountId, 'transfers', { destinationAccountId, amountInCents }, key);
  }

  /** Opens an account over HTTP; money goes in through a deposit, so the ledger explains it. */
  async open(user: Caller, cents = 0): Promise<string> {
    const res = await request(this.testApp.app.getHttpServer())
      .post('/v1/accounts')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(201);
    const { id } = res.body as { id: string };
    if (cents > 0) await this.deposit(user, id, cents).expect(201);
    return id;
  }

  close(user: Caller, accountId: string): request.Test {
    return request(this.testApp.app.getHttpServer())
      .post(`/v1/accounts/${accountId}/close`)
      .set('Authorization', `Bearer ${user.accessToken}`);
  }

  async balance(accountId: string): Promise<number> {
    const [row] = await this.db.query(
      `SELECT balance_cents FROM accounts WHERE id = '${accountId}'`,
    );
    return Number(row?.['balance_cents']);
  }

  /** The signed amounts of an account's entries, oldest first. */
  async entries(accountId: string): Promise<number[]> {
    const rows = await this.db.query(
      `SELECT CASE direction WHEN 'credit' THEN amount_cents ELSE -amount_cents END AS cents
       FROM ledger_entries WHERE account_id = '${accountId}' ORDER BY sequence`,
    );
    return rows.map((row) => Number(row['cents']));
  }

  /**
   * Accounts whose balance is not the sum of their entries, and entries whose balance does not
   * follow from the entry before. Both are empty as long as no money was lost, made or misnumbered.
   */
  async inconsistencies(): Promise<unknown[]> {
    return this.db.query(`
      SELECT 'balance' AS what, a.id FROM accounts a
        LEFT JOIN ledger_entries e ON e.account_id = a.id
        GROUP BY a.id
        HAVING a.balance_cents <> COALESCE(
          sum(CASE e.direction WHEN 'credit' THEN e.amount_cents ELSE -e.amount_cents END), 0)
      UNION ALL
      SELECT 'chain', id FROM (
        SELECT id, balance_after_cents,
          CASE direction WHEN 'credit' THEN amount_cents ELSE -amount_cents END
            + lag(balance_after_cents, 1, 0::bigint)
              OVER (PARTITION BY account_id ORDER BY sequence) AS expected
        FROM ledger_entries
      ) AS chain WHERE balance_after_cents <> expected`);
  }
}
