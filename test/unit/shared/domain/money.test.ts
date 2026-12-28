import { describe, expect, it } from 'vitest';
import { Money } from '../../../../src/shared/domain/money.js';

const MAX = 9_007_199_254_740_991n;
const INVALID = { code: 'INVALID_MONEY', kind: 'validation' };

describe('Money', () => {
  describe('ofCents', () => {
    it.each([0n, 1n, 123_456n, MAX])('accepts %s', (cents) => {
      expect(Money.ofCents(cents).cents).toBe(cents);
    });

    it.each([-1n, MAX + 1n, -MAX])('refuses %s', (cents) => {
      expect(() => Money.ofCents(cents)).toThrow(
        expect.objectContaining({
          ...INVALID,
          message: 'Money must be between 0 and 9007199254740991 cents',
        }),
      );
    });
  });

  describe('operationAmount', () => {
    it.each([1n, 100n, 1_000_000_000n])('accepts %s', (cents) => {
      expect(Money.operationAmount(cents).cents).toBe(cents);
    });

    it.each([0n, -1n, 1_000_000_001n, MAX])('refuses %s', (cents) => {
      expect(() => Money.operationAmount(cents)).toThrow(
        expect.objectContaining({
          ...INVALID,
          message: 'An amount must be between 1 and 1000000000 cents',
        }),
      );
    });
  });

  it('adds and subtracts exactly, far beyond what a double can tell apart', () => {
    const big = Money.ofCents(MAX - 1n);
    expect(big.plus(Money.ofCents(1n)).cents).toBe(MAX);
    expect(Money.ofCents(MAX).minus(Money.ofCents(1n)).cents).toBe(MAX - 1n);
  });

  it('refuses a sum above the maximum and a difference below zero', () => {
    expect(() => Money.ofCents(MAX).plus(Money.ofCents(1n))).toThrow(
      expect.objectContaining(INVALID),
    );
    expect(() => Money.ofCents(0n).minus(Money.ofCents(1n))).toThrow(
      expect.objectContaining(INVALID),
    );
  });

  it('compares', () => {
    expect(Money.ofCents(1n).isLessThan(Money.ofCents(2n))).toBe(true);
    expect(Money.ofCents(2n).isLessThan(Money.ofCents(2n))).toBe(false);
    expect(Money.ofCents(3n).isLessThan(Money.ofCents(2n))).toBe(false);
    expect(Money.ofCents(0n).isZero()).toBe(true);
    expect(Money.ofCents(1n).isZero()).toBe(false);
  });

  it('reports whether a number of cents is a valid balance without throwing', () => {
    expect(Money.isValid(MAX)).toBe(true);
    expect(Money.isValid(MAX + 1n)).toBe(false);
    expect(Money.isValid(-1n)).toBe(false);
  });
});
