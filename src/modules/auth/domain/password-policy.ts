import { PasswordNotAllowedError } from './errors.js';

// Length is what makes a password hard to guess; composition rules only make it predictable. The
// maximum bounds the work one request can ask of the hash function.
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export function assertPasswordAllowed(password: string): void {
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    throw new PasswordNotAllowedError(
      `The password must have ${String(PASSWORD_MIN_LENGTH)} to ${String(PASSWORD_MAX_LENGTH)} characters`,
    );
  }
}
