import { beforeEach, describe, expect, it } from 'vitest';
import { CloseAccount } from '../../../../src/modules/accounts/application/close-account.use-case.js';
import { Account } from '../../../../src/modules/accounts/contract.js';
import { Money } from '../../../../src/shared/domain/money.js';
import { FixedClock } from '../../../support/in-memory/fixed-clock.js';
import { InMemoryAccountRepository } from '../../../support/in-memory/in-memory-account.repository.js';
import { InMemoryUnitOfWork } from '../../../support/in-memory/in-memory-unit-of-work.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const STRANGER = '33333333-3333-4333-8333-333333333333';
const ID = '22222222-2222-4222-8222-222222222222';
const MISSING = '44444444-4444-4444-8444-444444444444';

describe('CloseAccount', () => {
  let clock: FixedClock;
  let accounts: InMemoryAccountRepository;
  let closeAccount: CloseAccount;

  const stored = async (id = ID) => (await accounts.findById(id))?.snapshot();
  const seed = async (cents = 0n): Promise<void> => {
    const account = Account.open({ id: ID, ownerId: OWNER, now: clock.now() });
    if (cents > 0n) account.credit(Money.ofCents(cents));
    await accounts.add(account);
  };

  beforeEach(() => {
    clock = new FixedClock();
    accounts = new InMemoryAccountRepository();
    closeAccount = new CloseAccount(new InMemoryUnitOfWork([accounts]), accounts, clock);
  });

  it('closes an empty account of the caller and stores it', async () => {
    await seed();
    clock.advanceSeconds(60);

    const closed = await closeAccount.execute({ accountId: ID, userId: OWNER });

    expect(closed.snapshot()).toMatchObject({ status: 'closed', closedAt: clock.now() });
    expect(await stored()).toMatchObject({ status: 'closed', closedAt: clock.now() });
  });

  it('locks the row before it reads the balance', async () => {
    await seed();
    await closeAccount.execute({ accountId: ID, userId: OWNER });
    expect(accounts.locks).toEqual([[ID]]);
  });

  it('answers the same for another user account and for an unknown id', async () => {
    await seed();

    const other = await closeAccount
      .execute({ accountId: ID, userId: STRANGER })
      .catch((error: unknown) => error);
    const unknown = await closeAccount
      .execute({ accountId: MISSING, userId: STRANGER })
      .catch((error: unknown) => error);

    expect(other).toMatchObject({ code: 'ACCOUNT_NOT_FOUND', kind: 'not_found' });
    expect(unknown).toMatchObject({ code: 'ACCOUNT_NOT_FOUND', kind: 'not_found' });
    expect((other as Error).message).toBe((unknown as Error).message);
    expect(await stored()).toMatchObject({ status: 'open' });
  });

  it('does not lock a row that is not the caller own', async () => {
    await seed();
    await expect(closeAccount.execute({ accountId: ID, userId: STRANGER })).rejects.toMatchObject({
      code: 'ACCOUNT_NOT_FOUND',
    });
    await expect(
      closeAccount.execute({ accountId: MISSING, userId: STRANGER }),
    ).rejects.toMatchObject({
      code: 'ACCOUNT_NOT_FOUND',
    });
    expect(accounts.locks).toEqual([]);
  });

  it('refuses an account that holds money and leaves it open', async () => {
    await seed(100n);
    await expect(closeAccount.execute({ accountId: ID, userId: OWNER })).rejects.toMatchObject({
      code: 'ACCOUNT_NOT_EMPTY',
    });
    expect(await stored()).toMatchObject({ status: 'open', balanceCents: 100n });
  });

  it('refuses an account that is already closed', async () => {
    await seed();
    await closeAccount.execute({ accountId: ID, userId: OWNER });
    await expect(closeAccount.execute({ accountId: ID, userId: OWNER })).rejects.toMatchObject({
      code: 'ACCOUNT_CLOSED',
    });
  });
});
