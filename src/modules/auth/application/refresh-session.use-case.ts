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

    const refreshToken = await this.rotate(presented);
    if (refreshToken === undefined) {
      // A token that was already spent may have been stolen, and nothing tells the thief from the
      // owner, so both lose the session. This is a unit of its own, after the one above ended: the
      // error below must not roll the revocation back. For a token that merely expired it changes
      // nothing, because only the newest token of a family is unspent.
      await this.uow.run(() =>
        this.refreshTokens.revokeFamily(presented.familyId, this.clock.now()),
      );
      throw new InvalidRefreshTokenError();
    }
    const access = await this.accessTokens.issue(presented.userId);
    return { accessToken: access.token, refreshToken, expiresInSeconds: access.expiresInSeconds };
  }

  /**
   * Spends the token and stores its successor as one unit, so a caller that lost the race finds the
   * successor committed when it revokes the family. Returns `undefined` if the token is not usable.
   */
  private async rotate(presented: RefreshToken): Promise<string | undefined> {
    const now = this.clock.now();
    if (presented.isExpired(now)) return undefined;
    return this.uow.run(async () => {
      if (!(await this.refreshTokens.spend(presented, now))) return undefined;
      const { token, tokenHash } = this.generator.generate();
      await this.refreshTokens.add(
        presented.successor({ tokenHash, now, ttlSeconds: this.generator.ttlSeconds }),
      );
      return token;
    });
  }
}
