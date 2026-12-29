import { Money } from '../../../shared/domain/money.js';
import {
  AccountClosedError,
  AccountNotEmptyError,
  BalanceLimitExceededError,
  InsufficientFundsError,
} from './errors.js';

export type AccountStatus = 'open' | 'closed';

/** The persisted form of an account: plain values, with no behaviour. */
export interface AccountSnapshot {
  readonly id: string;
  readonly ownerId: string;
  readonly status: AccountStatus;
  readonly balanceCents: bigint;
  readonly createdAt: Date;
  readonly closedAt: Date | null;
}

/**
 * A bank account. Its rules live here, so every route to a balance (a deposit, a transfer, a
 * close) goes through the same checks, and a failed check leaves the account untouched.
 */
export class Account {
  private constructor(
    private readonly id: string,
    private readonly ownerId: string,
    private readonly createdAt: Date,
    private status: AccountStatus,
    private balance: Money,
    private closedAt: Date | null,
  ) {}

  static open(input: { id: string; ownerId: string; now: Date }): Account {
    return new Account(input.id, input.ownerId, input.now, 'open', Money.ofCents(0n), null);
  }

  /**
   * Rebuilds an account from a stored row. A row that breaks an invariant (the database has a CHECK
   * for each, so this means someone bypassed it) throws a plain `Error`, not a domain error: the
   * client did nothing wrong, so the answer is a 500 and not a 4xx.
   */
  static restore(snapshot: AccountSnapshot): Account {
    const { id, ownerId, createdAt, status, balanceCents, closedAt } = snapshot;
    // Typed as a string: a row read from the database is not checked against the union.
    const stored: string = status;
    const broken = (reason: string): Error => new Error(`Account ${id} is corrupt: ${reason}`);
    if (stored !== 'open' && stored !== 'closed') throw broken('unknown status');
    if (!Money.isValid(balanceCents)) throw broken('balance out of range');
    if (status === 'open' && closedAt !== null) throw broken('open with a closing time');
    if (status === 'closed' && (closedAt === null || balanceCents !== 0n))
      throw broken('closed without a closing time or with money');
    return new Account(id, ownerId, createdAt, status, Money.ofCents(balanceCents), closedAt);
  }

  isOwnedBy(userId: string): boolean {
    return this.ownerId === userId;
  }

  debit(amount: Money): void {
    this.assertOpen();
    if (this.balance.isLessThan(amount)) throw new InsufficientFundsError();
    this.balance = this.balance.minus(amount);
  }

  credit(amount: Money): void {
    this.assertOpen();
    if (!Money.isValid(this.balance.cents + amount.cents)) throw new BalanceLimitExceededError();
    this.balance = this.balance.plus(amount);
  }

  close(now: Date): void {
    this.assertOpen();
    if (!this.balance.isZero()) throw new AccountNotEmptyError();
    this.status = 'closed';
    this.closedAt = now;
  }

  snapshot(): AccountSnapshot {
    return {
      id: this.id,
      ownerId: this.ownerId,
      status: this.status,
      balanceCents: this.balance.cents,
      createdAt: this.createdAt,
      closedAt: this.closedAt,
    };
  }

  private assertOpen(): void {
    if (this.status === 'closed') throw new AccountClosedError();
  }
}
