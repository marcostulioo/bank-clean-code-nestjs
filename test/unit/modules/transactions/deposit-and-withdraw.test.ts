import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Account } from '../../../../src/modules/accounts/contract.js';
import { Deposit } from '../../../../src/modules/transactions/application/deposit.use-case.js';
import { Withdraw } from '../../../../src/modules/transactions/application/withdraw.use-case.js';
import { ANA, ANA_ACCOUNT, BRUNO, MISSING, TransactionsFixture } from './transactions-fixture.js';

const MAX = 9_007_199_254_740_991n;

describe.each([
  { name: 'Deposit', UseCase: Deposit, type: 'deposit', direction: 'credit', after: 1_300n },
  { name: 'Withdraw', UseCase: Withdraw, type: 'withdrawal', direction: 'debit', after: 700n },
])('$name', ({ UseCase, type, direction, after }) => {
  let fixture: TransactionsFixture;
  let useCase: Deposit | Withdraw;

  beforeEach(async () => {
    fixture = new TransactionsFixture();
    await fixture.open(ANA_ACCOUNT, ANA, 1_000n);
    useCase = new UseCase(fixture.uow, fixture.accounts, fixture.transactions, fixture.clock);
  });

  const run = (change: Partial<{ accountId: string; userId: string; amountCents: bigint }> = {}) =>
    useCase.execute({ accountId: ANA_ACCOUNT, userId: ANA, amountCents: 300n, ...change });
  const expectNothingChanged = async (): Promise<void> => {
    expect(await fixture.balanceOf(ANA_ACCOUNT)).toBe(1_000n);
    expect(fixture.transactions.stored).toEqual([]);
  };

  it('moves the balance and writes one entry with the balance after it', async () => {
    fixture.clock.advanceSeconds(60);

    const transaction = await run();

    expect(await fixture.balanceOf(ANA_ACCOUNT)).toBe(after);
    expect(fixture.transactions.stored).toEqual([transaction]);
    expect(transaction).toMatchObject({ type, createdAt: fixture.clock.now() });
    expect(transaction.entries).toEqual([
      {
        id: expect.any(String) as string,
        accountId: ANA_ACCOUNT,
        direction,
        amountCents: 300n,
        balanceAfterCents: after,
      },
    ]);
  });

  it('checks the owner again on the locked row, not only on the first read', async () => {
    const stale = Account.open({ id: ANA_ACCOUNT, ownerId: BRUNO, now: fixture.clock.now() });
    vi.spyOn(fixture.accounts, 'findById').mockResolvedValueOnce(stale);
    await expect(run({ userId: BRUNO })).rejects.toMatchObject({ code: 'ACCOUNT_NOT_FOUND' });
    await expectNothingChanged();
  });

  it('locks the row before it reads the balance', async () => {
    await run();
    expect(fixture.accounts.locks).toEqual([[ANA_ACCOUNT]]);
  });

  it.each([
    ['another user account', { userId: BRUNO }],
    ['an unknown account', { accountId: MISSING }],
  ])('answers ACCOUNT_NOT_FOUND for %s, without taking a lock', async (_name, change) => {
    await expect(run(change)).rejects.toMatchObject({ code: 'ACCOUNT_NOT_FOUND' });
    expect(fixture.accounts.locks).toEqual([]);
    await expectNothingChanged();
  });

  // The HTTP schema refuses these first. This is what protects any other caller of the use case:
  // the entity itself accepts zero.
  it.each([0n, -1n, 1_000_000_001n])('refuses an amount of %s', async (amountCents) => {
    await expect(run({ amountCents })).rejects.toMatchObject({ code: 'INVALID_MONEY' });
    await expectNothingChanged();
  });

  it('puts the balance back when the ledger cannot be written', async () => {
    fixture.transactions.failure = new Error('ledger down');
    await expect(run()).rejects.toThrow('ledger down');
    await expectNothingChanged();
  });

  it('refuses a closed account', async () => {
    await fixture.open(MISSING, ANA, 0n);
    await fixture.close(MISSING);
    await expect(run({ accountId: MISSING })).rejects.toMatchObject({ code: 'ACCOUNT_CLOSED' });
    expect(fixture.transactions.stored).toEqual([]);
  });
});

describe('the limits of a balance', () => {
  it('lets a withdrawal empty the account, and not one cent more', async () => {
    const fixture = new TransactionsFixture();
    await fixture.open(ANA_ACCOUNT, ANA, 1_000n);
    const withdraw = new Withdraw(
      fixture.uow,
      fixture.accounts,
      fixture.transactions,
      fixture.clock,
    );
    const request = { accountId: ANA_ACCOUNT, userId: ANA };

    await expect(withdraw.execute({ ...request, amountCents: 1_001n })).rejects.toMatchObject({
      code: 'INSUFFICIENT_FUNDS',
    });
    expect(fixture.transactions.stored).toEqual([]);

    await withdraw.execute({ ...request, amountCents: 1_000n });
    expect(await fixture.balanceOf(ANA_ACCOUNT)).toBe(0n);
  });

  it('refuses a deposit that would pass the largest balance', async () => {
    const fixture = new TransactionsFixture();
    await fixture.open(ANA_ACCOUNT, ANA, MAX);
    const deposit = new Deposit(fixture.uow, fixture.accounts, fixture.transactions, fixture.clock);

    await expect(
      deposit.execute({ accountId: ANA_ACCOUNT, userId: ANA, amountCents: 1n }),
    ).rejects.toMatchObject({ code: 'BALANCE_LIMIT_EXCEEDED' });
    expect(await fixture.balanceOf(ANA_ACCOUNT)).toBe(MAX);
    expect(fixture.transactions.stored).toEqual([]);
  });
});
