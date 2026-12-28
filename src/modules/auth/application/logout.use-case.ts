import type { Clock } from '../../../shared/application/clock.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import type { RefreshTokenGenerator } from './ports/refresh-token.generator.js';
import type { RefreshTokenRepository } from './ports/refresh-token.repository.js';

export class Logout {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly refreshTokens: RefreshTokenRepository,
    private readonly generator: RefreshTokenGenerator,
    private readonly clock: Clock,
  ) {}

  /** Succeeds for an unknown token too: the caller wants to be signed out, and already is. */
  async execute(input: { refreshToken: string }): Promise<void> {
    const token = await this.refreshTokens.findByHash(this.generator.hash(input.refreshToken));
    if (token === undefined) return;
    await this.uow.run(() => this.refreshTokens.revokeFamily(token.familyId, this.clock.now()));
  }
}
