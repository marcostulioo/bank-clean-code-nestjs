import type { Clock } from '../../../shared/application/clock.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import { InvalidRefreshTokenError } from '../domain/errors.js';
import type { RefreshToken } from '../domain/refresh-token.js';
import type { AccessTokenService } from './ports/access-token.service.js';
import type { RefreshTokenGenerator } from './ports/refresh-token.generator.js';
import type { RefreshTokenRepository } from './ports/refresh-token.repository.js';
import type { Session } from './session.js';

export class RefreshSession {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly refreshTokens: RefreshTokenRepository,
    private readonly accessTokens: AccessTokenService,
    private readonly generator: RefreshTokenGenerator,
    private readonly clock: Clock,
  ) {}

  async execute(input: { refreshToken: string }): Promise<Session> {
    const presented = await this.refreshTokens.findByHash(this.generator.hash(input.refreshToken));
    if (presented === undefined) throw new InvalidRefreshTokenError();

    const refreshToken = await this.uow.run(() => this.rotateOrRevoke(presented));
    // Thrown only here, after the unit committed: inside it, the error would undo the revocation.
    if (refreshToken === undefined) throw new InvalidRefreshTokenError();

    const access = await this.accessTokens.issue(presented.userId);
    return { accessToken: access.token, refreshToken, expiresInSeconds: access.expiresInSeconds };
  }

  /**
   * Spends the token and stores its successor, or revokes the family and returns `undefined`.
   *
   * A token that was already spent may have been stolen, and nothing tells the thief from the
   * owner, so both lose the session. For a token that merely expired the revocation changes
   * nothing, because only the newest token of a family is unspent.
   */
  private async rotateOrRevoke(presented: RefreshToken): Promise<string | undefined> {
    const now = this.clock.now();
    if (presented.isExpired(now) || !(await this.refreshTokens.spend(presented, now))) {
      await this.refreshTokens.revokeFamily(presented.familyId, now);
      return undefined;
    }
    const { token, tokenHash } = this.generator.generate();
    await this.refreshTokens.add(
      presented.successor({ tokenHash, now, ttlSeconds: this.generator.ttlSeconds }),
    );
    return token;
  }
}
