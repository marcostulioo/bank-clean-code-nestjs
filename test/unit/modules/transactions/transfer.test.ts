import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Account } from '../../../../src/modules/accounts/contract.js';
import { Transfer } from '../../../../src/modules/transactions/application/transfer.use-case.js';
import {
  ANA,
  ANA_ACCOUNT,
  BRUNO,
  BRUNO_ACCOUNT,
  MISSING,
  TransactionsFixture,
} from './transactions-fixture.js';

const MAX = 9_007_199_254_740_991n;

describe('Transfer', () => {
  let fixture: TransactionsFixture;
  let transfer: Transfer;

  beforeEach(async () => {
    fixture = new TransactionsFixture();
    await fixture.open(ANA_ACCOUNT, ANA, 1_000n);
    await fixture.open(BRUNO_ACCOUNT, BRUNO, 50n);
    transfer = new Transfer(fixture.uow, fixture.accounts, fixture.transactions, fixture.clock);
  });

  const run = (
    change: Partial<{
      accountId: string;
      userId: string;
      destinationAccountId: string;
      amountCents: bigint;
    }> = {},
  ) =>
    transfer.execute({
      accountId: ANA_ACCOUNT,
      userId: ANA,
      destinationAccountId: BRUNO_ACCOUNT,
      amountCents: 300n,
      ...change,
    });
  const expectNothingChanged = async (): Promise<void> => {
    expect(await fixture.balanceOf(ANA_ACCOUNT)).toBe(1_000n);
    expect(await fixture.balanceOf(BRUNO_ACCOUNT)).toBe(50n);
    expect(fixture.transactions.stored).toEqual([]);
  };

  it('writes one debit and one credit whose balances match the accounts', async () => {
    fixture.clock.advanceSeconds(60);

    const transaction = await run();

    expect(await fixture.balanceOf(ANA_ACCOUNT)).toBe(700n);
    expect(await fixture.balanceOf(BRUNO_ACCOUNT)).toBe(350n);
    expect(fixture.transactions.stored).toEqual([transaction]);
    expect(transaction).toMatchObject({ type: 'transfer', createdAt: fixture.clock.now() });
    expect(transaction.entries).toMatchObject([
      {
        accountId: ANA_ACCOUNT,
        direction: 'debit',
        amountCents: 300n,
        balanceAfterCents: 700n,
      },
      {
        accountId: BRUNO_ACCOUNT,
        direction: 'credit',
        amountCents: 300n,
        balanceAfterCents: 350n,
      },
    ]);
  });

  it('checks the owner again on the locked row, not only on the first read', async () => {
    const stale = Account.open({ id: ANA_ACCOUNT, ownerId: BRUNO, now: fixture.clock.now() });
    vi.spyOn(fixture.accounts, 'findById').mockResolvedValueOnce(stale);
    await expect(run({ userId: BRUNO })).rejects.toMatchObject({ code: 'ACCOUNT_NOT_FOUND' });
    await expectNothingChanged();
  });

  it('locks both accounts in one call, so their order is not up to the caller', async () => {
    await run();
    expect(fixture.accounts.locks).toEqual([[ANA_ACCOUNT, BRUNO_ACCOUNT]]);
  });

  it('works between two accounts of the same user', async () => {
    await fixture.open(MISSING, ANA, 0n);
    await run({ destinationAccountId: MISSING });
    expect(await fixture.balanceOf(MISSING)).toBe(300n);
  });

  it('refuses the same account on both sides before it reads or locks anything', async () => {
    await expect(run({ destinationAccountId: ANA_ACCOUNT })).rejects.toMatchObject({
      code: 'SAME_ACCOUNT_TRANSFER',
      kind: 'rule_violation',
    });
    // Also for an account that does not exist: the answer depends on the request alone.
    await expect(run({ accountId: MISSING, destinationAccountId: MISSING })).rejects.toMatchObject({
      code: 'SAME_ACCOUNT_TRANSFER',
    });
    expect(fixture.accounts.locks).toEqual([]);
    await expectNothingChanged();
  });

  it.each([
    ['a source the user does not own', { userId: BRUNO }],
    ['a source that does not exist', { accountId: MISSING }],
  ])('answers ACCOUNT_NOT_FOUND for %s, without taking a lock', async (_name, change) => {
    await expect(run(change)).rejects.toMatchObject({ code: 'ACCOUNT_NOT_FOUND' });
    expect(fixture.accounts.locks).toEqual([]);
    await expectNothingChanged();
  });

  it('answers ACCOUNT_NOT_FOUND for an unknown destination', async () => {
    await expect(run({ destinationAccountId: MISSING })).rejects.toMatchObject({
      code: 'ACCOUNT_NOT_FOUND',
    });
    await expectNothingChanged();
  });

  it('refuses more than the balance and saves nothing on either side', async () => {
    await expect(run({ amountCents: 1_001n })).rejects.toMatchObject({
      code: 'INSUFFICIENT_FUNDS',
    });
    await expectNothingChanged();
  });

  it.each([0n, -1n, 1_000_000_001n])('refuses an amount of %s', async (amountCents) => {
    await expect(run({ amountCents })).rejects.toMatchObject({ code: 'INVALID_MONEY' });
    await expectNothingChanged();
  });

  it('leaves the sender alone when the receiver cannot take the money', async () => {
    await fixture.open(MISSING, BRUNO, MAX);
    await expect(run({ destinationAccountId: MISSING })).rejects.toMatchObject({
      code: 'BALANCE_LIMIT_EXCEEDED',
    });
    await expectNothingChanged();
  });

  it('says which side is closed', async () => {
    await fixture.open(MISSING, ANA, 0n);
    await fixture.close(MISSING);
    await expect(run({ destinationAccountId: MISSING })).rejects.toMatchObject({
      code: 'DESTINATION_ACCOUNT_CLOSED',
    });
    await expect(run({ accountId: MISSING })).rejects.toMatchObject({ code: 'ACCOUNT_CLOSED' });
    await expectNothingChanged();
  });

  it('tells a sender who cannot pay nothing about the destination', async () => {
    await fixture.open(MISSING, BRUNO, 0n);
    await fixture.close(MISSING);
    await expect(run({ destinationAccountId: MISSING, amountCents: 1_001n })).rejects.toMatchObject(
      { code: 'INSUFFICIENT_FUNDS' },
    );
  });

  it('reports the source first when both sides are closed', async () => {
    const OTHER = '55555555-5555-4555-8555-555555555555';
    for (const id of [MISSING, OTHER]) {
      await fixture.open(id, ANA, 0n);
      await fixture.close(id);
    }
    await expect(run({ accountId: MISSING, destinationAccountId: OTHER })).rejects.toMatchObject({
      code: 'ACCOUNT_CLOSED',
    });
  });

  it('puts both balances back when the ledger cannot be written', async () => {
    fixture.transactions.failure = new Error('ledger down');
    await expect(run()).rejects.toThrow('ledger down');
    await expectNothingChanged();
  });
});
