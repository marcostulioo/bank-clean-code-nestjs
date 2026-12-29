import type { Account } from '../domain/account.js';
import type { AccountRepository } from './ports/account.repository.js';

export class ListAccounts {
  constructor(private readonly accounts: AccountRepository) {}

  execute(userId: string): Promise<Account[]> {
    return this.accounts.findByOwner(userId);
  }
}
