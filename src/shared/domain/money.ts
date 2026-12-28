import { DomainError, type ErrorKind } from './domain-error.js';

/** Largest number of cents a JSON number carries exactly, and so the largest balance. */
const MAX_CENTS = BigInt(Number.MAX_SAFE_INTEGER);

/** The limits of one deposit, withdrawal or transfer. */
export const MIN_OPERATION_CENTS = 1n;
export const MAX_OPERATION_CENTS = 1_000_000_000n;

export class InvalidMoneyError extends DomainError {
  readonly code = 'INVALID_MONEY';
  readonly kind: ErrorKind = 'validation';
}

/**
 * An amount of money in whole cents, never negative. It is a `bigint`, so adding and subtracting
 * stay exact; the upper limit is the largest integer a JSON number holds, so the API can send a
 * balance as a number without rounding it.
 */
export class Money {
  private constructor(readonly cents: bigint) {}

  /** Whether `cents` is a legal balance, for callers that must not throw. */
  static isValid(cents: bigint): boolean {
    return cents >= 0n && cents <= MAX_CENTS;
  }

  /** A balance or any amount in 0 to `Number.MAX_SAFE_INTEGER` cents. */
  static ofCents(cents: bigint): Money {
    if (!Money.isValid(cents))
      throw new InvalidMoneyError(`Money must be between 0 and ${String(MAX_CENTS)} cents`);
    return new Money(cents);
  }

  /** The amount of one deposit, withdrawal or transfer: at least 1 cent. */
  static operationAmount(cents: bigint): Money {
    if (cents < MIN_OPERATION_CENTS || cents > MAX_OPERATION_CENTS)
      throw new InvalidMoneyError(
        `An amount must be between ${String(MIN_OPERATION_CENTS)} and ${String(MAX_OPERATION_CENTS)} cents`,
      );
    return new Money(cents);
  }

  plus(other: Money): Money {
    return Money.ofCents(this.cents + other.cents);
  }

  minus(other: Money): Money {
    return Money.ofCents(this.cents - other.cents);
  }

  isLessThan(other: Money): boolean {
    return this.cents < other.cents;
  }

  isZero(): boolean {
    return this.cents === 0n;
  }
}
