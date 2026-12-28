import { describe, expect, it } from 'vitest';
import {
  AccountClosedError,
  AccountNotEmptyError,
  AccountNotFoundError,
  BalanceLimitExceededError,
  InsufficientFundsError,
  OwnerNotFoundError,
} from '../../../../src/modules/accounts/domain/errors.js';

// Clients switch on `code` and read `message` as the detail of the problem response, so both are
// part of the API.
describe('accounts errors', () => {
  it.each([
    [new AccountNotFoundError(), 'ACCOUNT_NOT_FOUND', 'not_found', 'Account not found'],
    [
      new InsufficientFundsError(),
      'INSUFFICIENT_FUNDS',
      'rule_violation',
      'The balance is too low for this operation',
    ],
    [
      new BalanceLimitExceededError(),
      'BALANCE_LIMIT_EXCEEDED',
      'rule_violation',
      'The balance would pass the largest amount an account can hold',
    ],
    [new AccountClosedError(), 'ACCOUNT_CLOSED', 'rule_violation', 'The account is closed'],
    [
      new AccountNotEmptyError(),
      'ACCOUNT_NOT_EMPTY',
      'rule_violation',
      'An account can only be closed with a zero balance',
    ],
    [
      new OwnerNotFoundError(),
      'INVALID_ACCESS_TOKEN',
      'unauthenticated',
      'A valid access token is required',
    ],
  ])('%s', (error, code, kind, message) => {
    expect(error).toMatchObject({ code, kind, message });
  });
});
