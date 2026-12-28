import type { Clock } from '../../../shared/application/clock.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import { Money } from '../../../shared/domain/money.js';
import { type AccountRepository, requireOwnedAccount } from '../../accounts/contract.js';
import { Transaction } from '../domain/transaction.js';
import type { TransactionRepository } from './ports/transaction.repository.js';

export class Withdraw {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly accounts: AccountRepository,
    private readonly transactions: TransactionRepository,
    private readonly clock: Clock,
  ) {}

  async execute(input: {
    accountId: string;
    userId: string;
    amountCents: bigint;
  }): Promise<Transaction> {
    const { accountId, userId } = input;
    const amount = Money.operationAmount(input.amountCents);
    // Unlocked first, so a stranger never waits on, or holds, a row that is not theirs.
    requireOwnedAccount(await this.accounts.findById(accountId), userId);
    return this.uow.run(async () => {
      const [locked] = await this.accounts.lockByIds([accountId]);
      const account = requireOwnedAccount(locked, userId);
      account.debit(amount);
      const transaction = Transaction.withdrawal({
        from: { accountId, balanceAfterCents: account.snapshot().balanceCents },
        amount,
        now: this.clock.now(),
      });
      await this.accounts.save(account);
      await this.transactions.add(transaction);
      return transaction;
    });
  }
}
