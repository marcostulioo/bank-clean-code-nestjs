import { DomainError, type ErrorKind } from '../../../shared/domain/domain-error.js';

export class InvalidEmailError extends DomainError {
  readonly code = 'INVALID_EMAIL';
  readonly kind: ErrorKind = 'validation';

  constructor() {
    super('The email address is not valid');
  }
}

export class PasswordNotAllowedError extends DomainError {
  readonly code = 'PASSWORD_NOT_ALLOWED';
  readonly kind: ErrorKind = 'validation';
}

export class EmailAlreadyRegisteredError extends DomainError {
  readonly code = 'EMAIL_ALREADY_REGISTERED';
  readonly kind: ErrorKind = 'conflict';

  constructor() {
    super('This email is already registered');
  }
}

/** One error for an unknown email and for a wrong password, so login does not tell them apart. */
export class InvalidCredentialsError extends DomainError {
  readonly code = 'INVALID_CREDENTIALS';
  readonly kind: ErrorKind = 'unauthenticated';

  constructor() {
    super('Email or password is incorrect');
  }
}

/** One error for unknown, expired, spent and revoked: the reason would only help a thief. */
export class InvalidRefreshTokenError extends DomainError {
  readonly code = 'INVALID_REFRESH_TOKEN';
  readonly kind: ErrorKind = 'unauthenticated';

  constructor() {
    super('The refresh token is not valid');
  }
}

export class InvalidAccessTokenError extends DomainError {
  readonly code = 'INVALID_ACCESS_TOKEN';
  readonly kind: ErrorKind = 'unauthenticated';

  constructor() {
    super('A valid access token is required');
  }
}
