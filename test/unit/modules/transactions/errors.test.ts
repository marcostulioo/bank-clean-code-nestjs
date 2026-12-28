import { expect, it } from 'vitest';
import { SameAccountTransferError } from '../../../../src/modules/transactions/domain/errors.js';

it('names a transfer to the same account as a rule violation', () => {
  expect(new SameAccountTransferError()).toMatchObject({
    code: 'SAME_ACCOUNT_TRANSFER',
    kind: 'rule_violation',
    message: 'A transfer needs two different accounts',
  });
});
