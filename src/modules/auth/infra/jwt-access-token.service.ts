import { Injectable } from '@nestjs/common';
import { JsonWebTokenError, JwtService } from '@nestjs/jwt';
import { z } from 'zod';
import { Clock } from '../../../shared/application/clock.js';
import { AppConfig } from '../../../shared/config/app-config.js';
import {
  AccessTokenService,
  type AuthenticatedUser,
  type IssuedAccessToken,
} from '../application/ports/access-token.service.js';
import { InvalidAccessTokenError } from '../domain/errors.js';

const ALGORITHM = 'HS256';

// The library accepts a token without `exp`, which would never expire.
const claimsSchema = z.object({ sub: z.uuid(), exp: z.number() });

// Expired and not-yet-valid tokens are subclasses. The library parses the payload before it checks the
// signature and lets the SyntaxError out, so anyone can cause one: it is a bad token, not our fault.
const isTokenError = (error: unknown): boolean =>
  error instanceof JsonWebTokenError || error instanceof SyntaxError;

@Injectable()
export class JwtAccessTokenService extends AccessTokenService {
  private readonly options: AppConfig['jwt'];

  constructor(
    private readonly jwt: JwtService,
    config: AppConfig,
    private readonly clock: Clock,
  ) {
    super();
    this.options = config.jwt;
  }

  async issue(userId: string): Promise<IssuedAccessToken> {
    const { secret, issuer, audience, accessTtlSeconds } = this.options;
    const token = await this.jwt.signAsync(
      { iat: this.nowInSeconds() },
      {
        secret,
        algorithm: ALGORITHM,
        issuer,
        audience,
        subject: userId,
        expiresIn: accessTtlSeconds,
      },
    );
    return { token, expiresInSeconds: accessTtlSeconds };
  }

  async verify(token: string): Promise<AuthenticatedUser> {
    const { secret, issuer, audience } = this.options;
    // `algorithms` is pinned so the token's own header never chooses how it is checked.
    const claims = await this.jwt
      .verifyAsync<object>(token, {
        secret,
        algorithms: [ALGORITHM],
        issuer,
        audience,
        clockTimestamp: this.nowInSeconds(),
      })
      .catch((error: unknown) => {
        if (isTokenError(error)) throw new InvalidAccessTokenError();
        throw error;
      });
    const parsed = claimsSchema.safeParse(claims);
    if (!parsed.success) throw new InvalidAccessTokenError();
    return { id: parsed.data.sub };
  }

  private nowInSeconds(): number {
    return Math.floor(this.clock.now().getTime() / 1000);
  }
}
