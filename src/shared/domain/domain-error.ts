export type ErrorKind =
  'validation' | 'unauthenticated' | 'forbidden' | 'not_found' | 'conflict' | 'rule_violation';

/**
 * Base of every business error. It carries a stable `code` clients can switch on and a `kind`;
 * only the HTTP layer maps a kind to a status, so the domain never learns about HTTP.
 */
export abstract class DomainError extends Error {
  abstract readonly code: string;
  abstract readonly kind: ErrorKind;

  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}
