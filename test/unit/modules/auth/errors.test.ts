import { describe, expect, it } from 'vitest';
import {
  EmailAlreadyRegisteredError,
  InvalidAccessTokenError,
  InvalidCredentialsError,
  InvalidEmailError,
  InvalidRefreshTokenError,
} from '../../../../src/modules/auth/domain/errors.js';

// Clients switch on `code` and `kind` sets the status, so both are pinned. The wording of
// `message` may change, but it must say something.
describe('auth errors', () => {
  it.each([
    [new InvalidEmailError(), 'INVALID_EMAIL', 'validation'],
    [new EmailAlreadyRegisteredError(), 'EMAIL_ALREADY_REGISTERED', 'conflict'],
    [new InvalidCredentialsError(), 'INVALID_CREDENTIALS', 'unauthenticated'],
    [new InvalidRefreshTokenError(), 'INVALID_REFRESH_TOKEN', 'unauthenticated'],
    [new InvalidAccessTokenError(), 'INVALID_ACCESS_TOKEN', 'unauthenticated'],
  ])('%s', (error, code, kind) => {
    expect(error).toMatchObject({ code, kind, message: expect.stringMatching(/\S/) as string });
  });
});
