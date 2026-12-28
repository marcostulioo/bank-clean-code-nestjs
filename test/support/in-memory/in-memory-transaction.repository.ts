import { TransactionRepository } from '../../../src/modules/transactions/application/ports/transaction.repository.js';
import type { Transaction } from '../../../src/modules/transactions/domain/transaction.js';
import type { Restorable } from './in-memory-unit-of-work.js';

export class InMemoryTransactionRepository extends TransactionRepository implements Restorable {
  private rows: readonly Transaction[] = [];
  /** Set it to make the next `add` fail, as a database would in the middle of a unit. */
  failure: Error | undefined;

  get stored(): readonly Transaction[] {
    return this.rows;
  }

  snapshot(): () => void {
    const saved = this.rows;
    return () => {
      this.rows = saved;
    };
  }

  add(transaction: Transaction): Promise<void> {
    if (this.failure) return Promise.reject(this.failure);
    this.rows = [...this.rows, transaction];
    return Promise.resolve();
  }
}
