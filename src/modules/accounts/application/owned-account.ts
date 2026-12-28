import type { Account } from '../domain/account.js';
import { AccountNotFoundError } from '../domain/errors.js';

/**
 * The one place that decides whether a caller may see an account. An account that does not exist
 * and one that belongs to someone else are the same answer, so an id never confirms anything.
 * Every use case passes what it loaded through here instead of checking the owner itself.
 */
export function requireOwnedAccount(account: Account | undefined, userId: string): Account {
  if (account === undefined || !account.isOwnedBy(userId)) throw new AccountNotFoundError();
  return account;
}
