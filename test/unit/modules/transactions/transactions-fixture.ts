import { Account } from '../../../../src/modules/accounts/contract.js';
import { Money } from '../../../../src/shared/domain/money.js';
import { FixedClock } from '../../../support/in-memory/fixed-clock.js';
import { InMemoryAccountRepository } from '../../../support/in-memory/in-memory-account.repository.js';
import { InMemoryTransactionRepository } from '../../../support/in-memory/in-memory-transaction.repository.js';
import { InMemoryUnitOfWork } from '../../../support/in-memory/in-memory-unit-of-work.js';

export const ANA = '11111111-1111-4111-8111-111111111111';
export const BRUNO = '33333333-3333-4333-8333-333333333333';
export const ANA_ACCOUNT = 'bbbbbbbb-0000-4000-8000-000000000001';
export const BRUNO_ACCOUNT = 'aaaaaaaa-0000-4000-8000-000000000002';
export const MISSING = '44444444-4444-4444-8444-444444444444';

/** Ana's account sorts after Bruno's, so a lock taken "source first" would show. */
export class TransactionsFixture {
  readonly clock = new FixedClock();
  readonly accounts = new InMemoryAccountRepository();
  readonly transactions = new InMemoryTransactionRepository();
  readonly uow = new InMemoryUnitOfWork([this.accounts, this.transactions]);

  async open(id: string, ownerId: string, cents: bigint): Promise<void> {
    const account = Account.open({ id, ownerId, now: this.clock.now() });
    if (cents > 0n) account.credit(Money.ofCents(cents));
    await this.accounts.add(account);
  }

  async close(id: string): Promise<void> {
    const account = await this.accounts.findById(id);
    if (account === undefined) throw new Error(`No account ${id}`);
    account.close(this.clock.now());
    await this.accounts.save(account);
  }

  async balanceOf(id: string): Promise<bigint | undefined> {
    return (await this.accounts.findById(id))?.snapshot().balanceCents;
  }
}
