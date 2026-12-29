import type { Account } from '../../domain/account.js';

export abstract class AccountRepository {
  /** Stores a new account. Throws `OwnerNotFoundError` when the owner no longer exists. */
  abstract add(account: Account): Promise<void>;
  /**
   * Writes what can change after opening: status, balance and closing time. Throws when the row
   * does not exist, so a bug cannot lose a write silently.
   *
   * Runs only inside `UnitOfWork.run`, and the account must come from `lockByIds` in that unit:
   * saved after a plain `findById`, a concurrent update would be overwritten without a trace.
   */
  abstract save(account: Account): Promise<void>;
  /** Reads without locking: fine to show an account, never to decide a balance change. */
  abstract findById(id: string): Promise<Account | undefined>;
  /** Oldest first, then by id, so the order is the same on every call. */
  abstract findByOwner(ownerId: string): Promise<Account[]>;
  /**
   * Locks the rows (`SELECT ... FOR UPDATE`) until the unit of work ends, and returns them as they
   * are now. Duplicate ids count once, ids that do not exist are left out, and the rows are locked
   * in ascending id order, so two units locking the same accounts cannot deadlock. Throws when
   * called outside `UnitOfWork.run`: a lock taken outside one is released at once.
   */
  abstract lockByIds(ids: string[]): Promise<Account[]>;
}
