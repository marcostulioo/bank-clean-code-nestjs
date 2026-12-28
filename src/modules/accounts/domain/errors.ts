import { DomainError, type ErrorKind } from '../../../shared/domain/domain-error.js';

/** One error for an unknown id and for someone else's account, so ids are not confirmed. */
export class AccountNotFoundError extends DomainError {
  readonly code = 'ACCOUNT_NOT_FOUND';
  readonly kind: ErrorKind = 'not_found';

  constructor() {
    super('Account not found');
  }
}

export class InsufficientFundsError extends DomainError {
  readonly code = 'INSUFFICIENT_FUNDS';
  readonly kind: ErrorKind = 'rule_violation';

  constructor() {
    super('The balance is too low for this operation');
  }
}

export class BalanceLimitExceededError extends DomainError {
  readonly code = 'BALANCE_LIMIT_EXCEEDED';
  readonly kind: ErrorKind = 'rule_violation';

  constructor() {
    super('The balance would pass the largest amount an account can hold');
  }
}

export class AccountClosedError extends DomainError {
  readonly code = 'ACCOUNT_CLOSED';
  readonly kind: ErrorKind = 'rule_violation';

  constructor() {
    super('The account is closed');
  }
}

export class AccountNotEmptyError extends DomainError {
  readonly code = 'ACCOUNT_NOT_EMPTY';
  readonly kind: ErrorKind = 'rule_violation';

  constructor() {
    super('An account can only be closed with a zero balance');
  }
}

/**
 * The token names a user that no longer exists. The access token is trusted without a lookup, so
 * the missing owner shows up only when an account is written. Same code as the auth module uses
 * for a token it cannot accept: to the client it is the same failure.
 */
export class OwnerNotFoundError extends DomainError {
  readonly code = 'INVALID_ACCESS_TOKEN';
  readonly kind: ErrorKind = 'unauthenticated';

  constructor() {
    super('A valid access token is required');
  }
}
