import type { Clock } from '../../../shared/application/clock.js';
import { Account } from '../domain/account.js';
import type { AccountRepository } from './ports/account.repository.js';

export class OpenAccount {
  constructor(
    private readonly accounts: AccountRepository,
    private readonly clock: Clock,
  ) {}

  async execute(userId: string): Promise<Account> {
    const account = Account.open({
      id: crypto.randomUUID(),
      ownerId: userId,
      now: this.clock.now(),
    });
    await this.accounts.add(account);
    return account;
  }
}
