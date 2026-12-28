import type { Money } from '../../../shared/domain/money.js';
import { SameAccountTransferError } from './errors.js';

export type TransactionType = 'deposit' | 'withdrawal' | 'transfer';
export type EntryDirection = 'debit' | 'credit';

/** What a transaction did to one account, and the balance it left there. Never changed or deleted. */
export interface LedgerEntry {
  readonly id: string;
  readonly accountId: string;
  readonly direction: EntryDirection;
  readonly amountCents: bigint;
  readonly balanceAfterCents: bigint;
}

/** An account after its balance was moved. */
export interface MovedAccount {
  readonly accountId: string;
  readonly balanceAfterCents: bigint;
}

interface Movement {
  readonly amount: Money;
  readonly now: Date;
}

/** Called before any account is read, too: the answer depends on the request alone. */
export function assertDifferentAccounts(sourceId: string, destinationId: string): void {
  if (sourceId === destinationId) throw new SameAccountTransferError();
}

/**
 * One movement of money and the ledger entries it wrote, one per side. A transfer debits and
 * credits the same amount, so it never creates or destroys money.
 */
export class Transaction {
  readonly id = crypto.randomUUID();

  private constructor(
    readonly type: TransactionType,
    readonly createdAt: Date,
    readonly entries: readonly LedgerEntry[],
  ) {}

  static deposit({ into, amount, now }: Movement & { into: MovedAccount }): Transaction {
    return new Transaction('deposit', now, [entry('credit', into, amount)]);
  }

  static withdrawal({ from, amount, now }: Movement & { from: MovedAccount }): Transaction {
    return new Transaction('withdrawal', now, [entry('debit', from, amount)]);
  }

  static transfer({
    from,
    into,
    amount,
    now,
  }: Movement & { from: MovedAccount; into: MovedAccount }): Transaction {
    assertDifferentAccounts(from.accountId, into.accountId);
    return new Transaction('transfer', now, [
      entry('debit', from, amount),
      entry('credit', into, amount),
    ]);
  }

  entryOf(accountId: string): LedgerEntry {
    const found = this.entries.find((candidate) => candidate.accountId === accountId);
    if (found === undefined)
      throw new Error(`Transaction ${this.id} has no entry for account ${accountId}`);
    return found;
  }

  /** The account on the other side of a transfer; `null` for a deposit or a withdrawal. */
  counterpartyOf(accountId: string): string | null {
    return this.entries.find((candidate) => candidate.accountId !== accountId)?.accountId ?? null;
  }
}

function entry(direction: EntryDirection, account: MovedAccount, amount: Money): LedgerEntry {
  return { id: crypto.randomUUID(), direction, amountCents: amount.cents, ...account };
}
