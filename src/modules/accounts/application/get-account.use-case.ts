import type { Account } from '../domain/account.js';
import { requireOwnedAccount } from './owned-account.js';
import type { AccountRepository } from './ports/account.repository.js';

export class GetAccount {
  constructor(private readonly accounts: AccountRepository) {}

  async execute(input: { accountId: string; userId: string }): Promise<Account> {
    return requireOwnedAccount(await this.accounts.findById(input.accountId), input.userId);
  }
}
