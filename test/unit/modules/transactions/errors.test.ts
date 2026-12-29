import { expect, it } from 'vitest';
import {
  DestinationAccountClosedError,
  SameAccountTransferError,
} from '../../../../src/modules/transactions/domain/errors.js';

it.each([
  [new SameAccountTransferError(), 'SAME_ACCOUNT_TRANSFER'],
  [new DestinationAccountClosedError(), 'DESTINATION_ACCOUNT_CLOSED'],
])('%s is a rule violation', (error, code) => {
  expect(error).toMatchObject({
    code,
    kind: 'rule_violation',
    message: expect.stringMatching(/\S/) as string,
  });
});
