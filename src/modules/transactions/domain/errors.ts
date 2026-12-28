import { DomainError, type ErrorKind } from '../../../shared/domain/domain-error.js';

export class SameAccountTransferError extends DomainError {
  readonly code = 'SAME_ACCOUNT_TRANSFER';
  readonly kind: ErrorKind = 'rule_violation';

  constructor() {
    super('A transfer needs two different accounts');
  }
}
