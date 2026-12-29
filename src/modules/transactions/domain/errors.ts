import { DomainError, type ErrorKind } from '../../../shared/domain/domain-error.js';

export class SameAccountTransferError extends DomainError {
  readonly code = 'SAME_ACCOUNT_TRANSFER';
  readonly kind: ErrorKind = 'rule_violation';

  constructor() {
    super('A transfer needs two different accounts');
  }
}

/** Not the same code as a closed source: the sender can only act on knowing which side it is. */
export class DestinationAccountClosedError extends DomainError {
  readonly code = 'DESTINATION_ACCOUNT_CLOSED';
  readonly kind: ErrorKind = 'rule_violation';

  constructor() {
    super('The destination account is closed');
  }
}
