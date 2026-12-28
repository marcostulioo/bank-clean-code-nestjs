import { GetCurrentUser } from '../../../../src/modules/auth/application/get-current-user.use-case.js';
import { Login } from '../../../../src/modules/auth/application/login.use-case.js';
import { Logout } from '../../../../src/modules/auth/application/logout.use-case.js';
import { RefreshSession } from '../../../../src/modules/auth/application/refresh-session.use-case.js';
import { Register } from '../../../../src/modules/auth/application/register.use-case.js';
import {
  FakeAccessTokenService,
  FakePasswordHasher,
  InMemoryRefreshTokenRepository,
  InMemoryUserRepository,
  SequentialRefreshTokenGenerator,
} from '../../../support/in-memory/auth.js';
import { FixedClock } from '../../../support/in-memory/fixed-clock.js';
import { InMemoryUnitOfWork } from '../../../support/in-memory/in-memory-unit-of-work.js';

export const EMAIL = 'ana@example.com';
export const PASSWORD = 'correct horse battery';

/** Every auth use case wired to in-memory ports that share one state and one clock. */
export function authFixture() {
  const clock = new FixedClock();
  const users = new InMemoryUserRepository();
  const refreshTokens = new InMemoryRefreshTokenRepository();
  const uow = new InMemoryUnitOfWork([refreshTokens]);
  const hasher = new FakePasswordHasher();
  const accessTokens = new FakeAccessTokenService();
  const generator = new SequentialRefreshTokenGenerator();
  return {
    clock,
    uow,
    users,
    refreshTokens,
    hasher,
    generator,
    register: new Register(users, hasher, clock),
    login: new Login(users, refreshTokens, hasher, accessTokens, generator, clock),
    refresh: new RefreshSession(uow, refreshTokens, accessTokens, generator, clock),
    logout: new Logout(uow, refreshTokens, generator, clock),
    getCurrentUser: new GetCurrentUser(users),
  };
}
