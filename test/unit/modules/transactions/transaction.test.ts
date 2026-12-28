import { describe, expect, it } from 'vitest';
import { Transaction } from '../../../../src/modules/transactions/domain/transaction.js';
import { Money } from '../../../../src/shared/domain/money.js';
import { ANA_ACCOUNT, BRUNO_ACCOUNT, MISSING } from './transactions-fixture.js';

const NOW = new Date('2026-01-01T12:00:00.000Z');
const amount = Money.operationAmount(300n);
const ana = { accountId: ANA_ACCOUNT, balanceAfterCents: 700n };
const bruno = { accountId: BRUNO_ACCOUNT, balanceAfterCents: 1_300n };
const UUID = expect.stringMatching(/^[0-9a-f-]{36}$/) as string;

describe('Transaction', () => {
  it('records a deposit as one credit', () => {
    const deposit = Transaction.deposit({ into: ana, amount, now: NOW });

    expect(deposit).toMatchObject({ id: UUID, type: 'deposit', createdAt: NOW });
    expect(deposit.entries).toEqual([{ id: UUID, direction: 'credit', amountCents: 300n, ...ana }]);
    expect(deposit.counterpartyOf(ANA_ACCOUNT)).toBeNull();
  });

  it('records a withdrawal as one debit', () => {
    const withdrawal = Transaction.withdrawal({ from: ana, amount, now: NOW });

    expect(withdrawal).toMatchObject({ id: UUID, type: 'withdrawal', createdAt: NOW });
    expect(withdrawal.entries).toEqual([
      { id: UUID, direction: 'debit', amountCents: 300n, ...ana },
    ]);
    expect(withdrawal.counterpartyOf(ANA_ACCOUNT)).toBeNull();
  });

  it('records a transfer as a debit and a credit of the same amount', () => {
    const transfer = Transaction.transfer({ from: ana, into: bruno, amount, now: NOW });

    expect(transfer).toMatchObject({ id: UUID, type: 'transfer', createdAt: NOW });
    expect(transfer.entries).toEqual([
      { id: UUID, direction: 'debit', amountCents: 300n, ...ana },
      { id: UUID, direction: 'credit', amountCents: 300n, ...bruno },
    ]);
    expect(new Set([transfer.id, ...transfer.entries.map(({ id }) => id)]).size).toBe(3);
  });

  it('gives each side of a transfer its own entry and the other account', () => {
    const transfer = Transaction.transfer({ from: ana, into: bruno, amount, now: NOW });

    expect(transfer.entryOf(ANA_ACCOUNT)).toMatchObject(ana);
    expect(transfer.entryOf(BRUNO_ACCOUNT)).toMatchObject(bruno);
    expect(transfer.counterpartyOf(ANA_ACCOUNT)).toBe(BRUNO_ACCOUNT);
    expect(transfer.counterpartyOf(BRUNO_ACCOUNT)).toBe(ANA_ACCOUNT);
  });

  it('fails loudly when asked about an account it did not touch', () => {
    const deposit = Transaction.deposit({ into: ana, amount, now: NOW });
    expect(() => deposit.entryOf(MISSING)).toThrow(/no entry/);
  });

  it('cannot be a transfer from an account to itself', () => {
    expect(() => Transaction.transfer({ from: ana, into: ana, amount, now: NOW })).toThrow(
      expect.objectContaining({ code: 'SAME_ACCOUNT_TRANSFER', kind: 'rule_violation' }),
    );
  });
});
