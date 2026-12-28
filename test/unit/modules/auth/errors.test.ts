import { describe, expect, it } from 'vitest';
import {
  EmailAlreadyRegisteredError,
  InvalidAccessTokenError,
  InvalidCredentialsError,
  InvalidEmailError,
  InvalidRefreshTokenError,
} from '../../../../src/modules/auth/domain/errors.js';

// Clients switch on `code` and read `message` as the detail of the problem response, so both are
// part of the API.
describe('auth errors', () => {
  it.each([
    [new InvalidEmailError(), 'INVALID_EMAIL', 'validation', 'The email address is not valid'],
    [
      new EmailAlreadyRegisteredError(),
      'EMAIL_ALREADY_REGISTERED',
      'conflict',
      'This email is already registered',
    ],
    [
      new InvalidCredentialsError(),
      'INVALID_CREDENTIALS',
      'unauthenticated',
      'Email or password is incorrect',
    ],
    [
      new InvalidRefreshTokenError(),
      'INVALID_REFRESH_TOKEN',
      'unauthenticated',
      'The refresh token is not valid',
    ],
    [
      new InvalidAccessTokenError(),
      'INVALID_ACCESS_TOKEN',
      'unauthenticated',
      'A valid access token is required',
    ],
  ])('%s', (error, code, kind, message) => {
    expect(error).toMatchObject({ code, kind, message });
  });
});
