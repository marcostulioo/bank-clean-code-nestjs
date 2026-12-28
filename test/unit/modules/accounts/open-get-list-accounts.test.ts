import { beforeEach, describe, expect, it } from 'vitest';
import { GetAccount } from '../../../../src/modules/accounts/application/get-account.use-case.js';
import { ListAccounts } from '../../../../src/modules/accounts/application/list-accounts.use-case.js';
import { OpenAccount } from '../../../../src/modules/accounts/application/open-account.use-case.js';
import { Account } from '../../../../src/modules/accounts/contract.js';
import { FixedClock } from '../../../support/in-memory/fixed-clock.js';
import { InMemoryAccountRepository } from '../../../support/in-memory/in-memory-account.repository.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const STRANGER = '33333333-3333-4333-8333-333333333333';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('OpenAccount, GetAccount and ListAccounts', () => {
  let clock: FixedClock;
  let accounts: InMemoryAccountRepository;

  beforeEach(() => {
    clock = new FixedClock();
    accounts = new InMemoryAccountRepository();
  });

  it('opens an empty account for the caller, with a new id, and stores it', async () => {
    const open = new OpenAccount(accounts, clock);

    const first = await open.execute(OWNER);
    const second = await open.execute(OWNER);

    expect(first.snapshot()).toMatchObject({
      ownerId: OWNER,
      status: 'open',
      balanceCents: 0n,
      createdAt: clock.now(),
      closedAt: null,
    });
    expect(first.snapshot().id).toMatch(UUID);
    expect(second.snapshot().id).not.toBe(first.snapshot().id);
    expect((await accounts.findById(first.snapshot().id))?.snapshot()).toEqual(first.snapshot());
  });

  it('gets an account of the caller', async () => {
    const account = await new OpenAccount(accounts, clock).execute(OWNER);
    const { id } = account.snapshot();

    const found = await new GetAccount(accounts).execute({ accountId: id, userId: OWNER });

    expect(found.snapshot()).toEqual(account.snapshot());
  });

  it('answers the same for another user account and for an unknown id', async () => {
    const { id } = (await new OpenAccount(accounts, clock).execute(OWNER)).snapshot();
    const get = new GetAccount(accounts);

    await expect(get.execute({ accountId: id, userId: STRANGER })).rejects.toMatchObject({
      code: 'ACCOUNT_NOT_FOUND',
      kind: 'not_found',
    });
    await expect(
      get.execute({ accountId: '44444444-4444-4444-8444-444444444444', userId: OWNER }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_NOT_FOUND', kind: 'not_found' });
  });

  it('lists only the accounts of the caller, oldest first', async () => {
    const open = new OpenAccount(accounts, clock);
    const older = await open.execute(OWNER);
    clock.advanceSeconds(1);
    const newer = await open.execute(OWNER);
    await accounts.add(
      Account.open({ id: crypto.randomUUID(), ownerId: STRANGER, now: clock.now() }),
    );

    const listed = await new ListAccounts(accounts).execute(OWNER);

    expect(listed.map((account) => account.snapshot().id)).toEqual([
      older.snapshot().id,
      newer.snapshot().id,
    ]);
    expect(
      await new ListAccounts(accounts).execute('55555555-5555-4555-8555-555555555555'),
    ).toEqual([]);
  });
});
