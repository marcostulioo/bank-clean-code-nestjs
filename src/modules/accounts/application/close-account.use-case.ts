import type { Clock } from '../../../shared/application/clock.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import type { Account } from '../domain/account.js';
import { requireOwnedAccount } from './owned-account.js';
import type { AccountRepository } from './ports/account.repository.js';

export class CloseAccount {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly accounts: AccountRepository,
    private readonly clock: Clock,
  ) {}

  async execute(input: { accountId: string; userId: string }): Promise<Account> {
    // An unlocked read first: the owner never changes, so a stranger is turned away at once instead
    // of queueing behind a lock on a row that is not theirs.
    requireOwnedAccount(await this.accounts.findById(input.accountId), input.userId);
    return this.uow.run(async () => {
      // The lock comes before the balance is read: a deposit that commits between the check and the
      // write would otherwise leave a closed account holding money.
      const [locked] = await this.accounts.lockByIds([input.accountId]);
      const account = requireOwnedAccount(locked, input.userId);
      account.close(this.clock.now());
      await this.accounts.save(account);
      return account;
    });
  }
}
