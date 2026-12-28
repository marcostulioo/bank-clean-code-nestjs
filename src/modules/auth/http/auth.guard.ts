import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC } from '../../../shared/http/public.decorator.js';
import { AccessTokenService } from '../application/ports/access-token.service.js';
import { InvalidAccessTokenError } from '../domain/errors.js';
import type { GuardedRequest } from './current-user.decorator.js';

const BEARER = /^Bearer ([^\s]+)$/i;

/**
 * Registered globally: a route is private unless it is marked `@Public()`.
 *
 * It trusts a valid token without asking the database, which keeps every request cheap. The price is
 * that a token outlives a logout or a deleted user until it expires (15 minutes by default). A route
 * that needs the user to exist loads it, as `GET /v1/auth/me` does.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly accessTokens: AccessTokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic === true) return true;

    const request = context.switchToHttp().getRequest<GuardedRequest>();
    const token = BEARER.exec(request.headers.authorization ?? '')?.[1];
    if (token === undefined) throw new InvalidAccessTokenError();
    request.user = await this.accessTokens.verify(token);
    return true;
  }
}
