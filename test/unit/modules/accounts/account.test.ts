import { describe, expect, it } from 'vitest';
import { Account, type AccountSnapshot } from '../../../../src/modules/accounts/contract.js';
import { Money } from '../../../../src/shared/domain/money.js';

const NOW = new Date('2026-01-01T12:00:00.000Z');
const LATER = new Date('2026-01-02T12:00:00.000Z');
const MAX = 9_007_199_254_740_991n;
const OWNER = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';

const open = (): Account => Account.open({ id: ID, ownerId: OWNER, now: NOW });
const openWith = (cents: bigint): Account => {
  const account = open();
  if (cents > 0n) account.credit(Money.ofCents(cents));
  return account;
};
const rule = (code: string): unknown => expect.objectContaining({ code, kind: 'rule_violation' });

describe('Account', () => {
  it('opens empty, with its owner and the time it was opened', () => {
    expect(open().snapshot()).toEqual({
      id: ID,
      ownerId: OWNER,
      status: 'open',
      balanceCents: 0n,
      createdAt: NOW,
      closedAt: null,
    });
  });

  it('knows its owner and nobody else', () => {
    expect(open().isOwnedBy(OWNER)).toBe(true);
    expect(open().isOwnedBy('33333333-3333-4333-8333-333333333333')).toBe(false);
  });

  describe('debit', () => {
    it('lowers the balance, down to exactly zero', () => {
      const account = openWith(1_000n);
      account.debit(Money.ofCents(400n));
      expect(account.snapshot().balanceCents).toBe(600n);
      account.debit(Money.ofCents(600n));
      expect(account.snapshot().balanceCents).toBe(0n);
    });

    it('refuses more than the balance and leaves the balance unchanged', () => {
      const account = openWith(1_000n);
      expect(() => {
        account.debit(Money.ofCents(1_001n));
      }).toThrow(rule('INSUFFICIENT_FUNDS'));
      expect(account.snapshot().balanceCents).toBe(1_000n);
    });
  });

  describe('credit', () => {
    it('raises the balance, up to exactly the maximum', () => {
      const account = openWith(MAX - 1n);
      account.credit(Money.ofCents(1n));
      expect(account.snapshot().balanceCents).toBe(MAX);
    });

    it('refuses to pass the maximum and leaves the balance unchanged', () => {
      const account = openWith(MAX);
      expect(() => {
        account.credit(Money.ofCents(1n));
      }).toThrow(rule('BALANCE_LIMIT_EXCEEDED'));
      expect(account.snapshot().balanceCents).toBe(MAX);
    });
  });

  describe('close', () => {
    it('closes an empty account and records when', () => {
      const account = open();
      account.close(LATER);
      expect(account.snapshot()).toMatchObject({ status: 'closed', closedAt: LATER });
    });

    it('refuses an account that still holds money', () => {
      const account = openWith(1n);
      expect(() => {
        account.close(LATER);
      }).toThrow(rule('ACCOUNT_NOT_EMPTY'));
      expect(account.snapshot()).toMatchObject({ status: 'open', closedAt: null });
    });

    it('closes after the money was taken out', () => {
      const account = openWith(500n);
      account.debit(Money.ofCents(500n));
      account.close(LATER);
      expect(account.snapshot().status).toBe('closed');
    });
  });

  describe('a closed account', () => {
    const closed = (): Account => {
      const account = open();
      account.close(LATER);
      return account;
    };

    it('refuses debit, credit and close, and stays as it was', () => {
      const account = closed();
      const before = account.snapshot();
      expect(() => {
        account.debit(Money.ofCents(1n));
      }).toThrow(rule('ACCOUNT_CLOSED'));
      expect(() => {
        account.credit(Money.ofCents(1n));
      }).toThrow(rule('ACCOUNT_CLOSED'));
      expect(() => {
        account.close(NOW);
      }).toThrow(rule('ACCOUNT_CLOSED'));
      expect(account.snapshot()).toEqual(before);
    });

    it('reports ACCOUNT_CLOSED before it looks at the amount', () => {
      expect(() => {
        closed().debit(Money.ofCents(0n));
      }).toThrow(rule('ACCOUNT_CLOSED'));
    });
  });

  describe('restore', () => {
    const valid: AccountSnapshot = {
      id: ID,
      ownerId: OWNER,
      status: 'open',
      balanceCents: 250n,
      createdAt: NOW,
      closedAt: null,
    };

    it('rebuilds what snapshot produced', () => {
      expect(Account.restore(valid).snapshot()).toEqual(valid);
      const closed = { ...valid, status: 'closed', balanceCents: 0n, closedAt: LATER } as const;
      expect(Account.restore(closed).snapshot()).toEqual(closed);
    });

    // A plain Error, not a DomainError: a stored row that breaks a rule is our bug (a 500), not
    // something the client did.
    it.each([
      ['a negative balance', { balanceCents: -1n }, 'balance out of range'],
      ['a balance above the maximum', { balanceCents: MAX + 1n }, 'balance out of range'],
      ['an unknown status', { status: 'frozen' as 'open' }, 'unknown status'],
      ['an open account with a closing time', { closedAt: LATER }, 'open with a closing time'],
      [
        'a closed account without a closing time',
        { status: 'closed', balanceCents: 0n },
        'closed without a closing time or with money',
      ],
      [
        'a closed account with money',
        { status: 'closed', closedAt: LATER },
        'closed without a closing time or with money',
      ],
    ] as const)('refuses %s', (_name, change, reason) => {
      const broken = { ...valid, ...change };
      expect(() => Account.restore(broken)).toThrow(
        new Error(`Account ${ID} is corrupt: ${reason}`),
      );
      expect(() => Account.restore(broken)).not.toThrow(
        expect.objectContaining({ code: expect.any(String) as string }),
      );
    });
  });
});
