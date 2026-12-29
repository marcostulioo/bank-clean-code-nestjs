import type { Clock } from '../../../shared/application/clock.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import { Money } from '../../../shared/domain/money.js';
import {
  AccountNotFoundError,
  type AccountRepository,
  requireOwnedAccount,
} from '../../accounts/contract.js';
import { DestinationAccountClosedError } from '../domain/errors.js';
import { Transaction, assertDifferentAccounts } from '../domain/transaction.js';
import type { TransactionRepository } from './ports/transaction.repository.js';

export class Transfer {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly accounts: AccountRepository,
    private readonly transactions: TransactionRepository,
    private readonly clock: Clock,
  ) {}

  async execute(input: {
    accountId: string;
    userId: string;
    destinationAccountId: string;
    amountCents: bigint;
  }): Promise<Transaction> {
    const { accountId, userId, destinationAccountId } = input;
    const amount = Money.operationAmount(input.amountCents);
    assertDifferentAccounts(accountId, destinationAccountId);
    // Unlocked first, so a stranger never waits on, or holds, a row that is not theirs.
    requireOwnedAccount(await this.accounts.findById(accountId), userId);
    return this.uow.run(async () => {
      // Both rows in one call, which locks them in ascending id order: taking the source first
      // would deadlock against a transfer going the other way.
      const locked = await this.accounts.lockByIds([accountId, destinationAccountId]);
      const find = (id: string) => locked.find((account) => account.snapshot().id === id);
      const source = requireOwnedAccount(find(accountId), userId);
      // The destination may belong to anyone; it only has to exist.
      const destination = find(destinationAccountId);
      if (destination === undefined) throw new AccountNotFoundError();

      source.debit(amount);
      // After the debit, so only a sender who could pay learns about the other account.
      if (destination.snapshot().status === 'closed') throw new DestinationAccountClosedError();
      destination.credit(amount);
      const transaction = Transaction.transfer({
        from: { accountId, balanceAfterCents: source.snapshot().balanceCents },
        into: {
          accountId: destinationAccountId,
          balanceAfterCents: destination.snapshot().balanceCents,
        },
        amount,
        now: this.clock.now(),
      });
      await this.accounts.save(source);
      await this.accounts.save(destination);
      await this.transactions.add(transaction);
      return transaction;
    });
  }
}
