import { describe, expect, it } from 'vitest';
import {
  AccountClosedError,
  AccountNotEmptyError,
  AccountNotFoundError,
  BalanceLimitExceededError,
  InsufficientFundsError,
  OwnerNotFoundError,
} from '../../../../src/modules/accounts/domain/errors.js';

// Clients switch on `code` and `kind` sets the status, so both are pinned. The wording of
// `message` may change, but it must say something.
describe('accounts errors', () => {
  it.each([
    [new AccountNotFoundError(), 'ACCOUNT_NOT_FOUND', 'not_found'],
    [new InsufficientFundsError(), 'INSUFFICIENT_FUNDS', 'rule_violation'],
    [new BalanceLimitExceededError(), 'BALANCE_LIMIT_EXCEEDED', 'rule_violation'],
    [new AccountClosedError(), 'ACCOUNT_CLOSED', 'rule_violation'],
    [new AccountNotEmptyError(), 'ACCOUNT_NOT_EMPTY', 'rule_violation'],
    [new OwnerNotFoundError(), 'INVALID_ACCESS_TOKEN', 'unauthenticated'],
  ])('%s', (error, code, kind) => {
    expect(error).toMatchObject({ code, kind, message: expect.stringMatching(/\S/) as string });
  });
});
