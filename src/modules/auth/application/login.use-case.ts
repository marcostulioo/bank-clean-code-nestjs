import type { Clock } from '../../../shared/application/clock.js';
import { Email } from '../domain/email.js';
import { InvalidCredentialsError } from '../domain/errors.js';
import { RefreshToken } from '../domain/refresh-token.js';
import type { AccessTokenService } from './ports/access-token.service.js';
import type { PasswordHasher } from './ports/password-hasher.js';
import type { RefreshTokenGenerator } from './ports/refresh-token.generator.js';
import type { RefreshTokenRepository } from './ports/refresh-token.repository.js';
import type { UserRepository } from './ports/user.repository.js';
import type { Session } from './session.js';

export class Login {
  constructor(
    private readonly users: UserRepository,
    private readonly refreshTokens: RefreshTokenRepository,
    private readonly hasher: PasswordHasher,
    private readonly accessTokens: AccessTokenService,
    private readonly generator: RefreshTokenGenerator,
    private readonly clock: Clock,
  ) {}

  async execute(input: { email: string; password: string }): Promise<Session> {
    const user = await this.users.findByEmail(Email.parse(input.email));
    // Always verified, also for an unknown email: skipping it would answer measurably faster.
    const matches = await this.hasher.verify(
      user?.passwordHash ?? this.hasher.dummyHash,
      input.password,
    );
    if (user === undefined || !matches) throw new InvalidCredentialsError();

    const { token, tokenHash } = this.generator.generate();
    await this.refreshTokens.add(
      RefreshToken.startFamily(user.id, {
        tokenHash,
        now: this.clock.now(),
        ttlSeconds: this.generator.ttlSeconds,
      }),
    );
    const access = await this.accessTokens.issue(user.id);
    return {
      accessToken: access.token,
      refreshToken: token,
      expiresInSeconds: access.expiresInSeconds,
    };
  }
}
