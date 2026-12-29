import {
  Account,
  AccountRepository,
  type AccountSnapshot,
} from '../../../src/modules/accounts/contract.js';
import type { Restorable } from './in-memory-unit-of-work.js';

/**
 * Keeps snapshots, not the objects: like a database row, what a caller got back changes nothing
 * until it calls `save`, and a failed unit of work puts the rows back.
 */
export class InMemoryAccountRepository extends AccountRepository implements Restorable {
  private rows = new Map<string, AccountSnapshot>();
  /** The ids of every `lockByIds` call, in order, so a test can check that a use case locked. */
  readonly locks: string[][] = [];

  snapshot(): () => void {
    const saved = new Map(this.rows);
    return () => {
      this.rows = saved;
    };
  }

  add(account: Account): Promise<void> {
    const { id } = account.snapshot();
    if (this.rows.has(id)) return Promise.reject(new Error(`Account ${id} already exists`));
    this.rows.set(id, account.snapshot());
    return Promise.resolve();
  }

  save(account: Account): Promise<void> {
    const snapshot = account.snapshot();
    if (!this.rows.has(snapshot.id))
      return Promise.reject(new Error(`Account ${snapshot.id} does not exist`));
    this.rows.set(snapshot.id, snapshot);
    return Promise.resolve();
  }

  findById(id: string): Promise<Account | undefined> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? undefined : Account.restore(row));
  }

  findByOwner(ownerId: string): Promise<Account[]> {
    const rows = [...this.rows.values()]
      .filter((row) => row.ownerId === ownerId)
      .sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
    return Promise.resolve(rows.map((row) => Account.restore(row)));
  }

  lockByIds(ids: string[]): Promise<Account[]> {
    this.locks.push(ids);
    const found = [...new Set(ids)].sort().flatMap((id) => {
      const row = this.rows.get(id);
      return row === undefined ? [] : [Account.restore(row)];
    });
    return Promise.resolve(found);
  }
}
