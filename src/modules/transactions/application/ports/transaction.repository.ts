import type { Transaction } from '../../domain/transaction.js';

export abstract class TransactionRepository {
  /**
   * Appends the transaction and its ledger entries.
   *
   * Runs only inside `UnitOfWork.run`, in the unit that locked and saved the accounts: the ledger
   * and the balances commit together, and the entries of an account are numbered in the order its
   * balance changed.
   */
  abstract add(transaction: Transaction): Promise<void>;
}
