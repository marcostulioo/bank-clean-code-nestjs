import { createHash } from 'node:crypto';
import { type ExecutionContext, Injectable, Module, SetMetadata } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppConfig } from '../config/app-config.js';

const AUTH_RATE_LIMIT = 'AUTH_RATE_LIMIT';

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

// A named throttler answers `Retry-After-auth`; clients look for the plain `Retry-After`.
@Injectable()
class RetryAfterThrottlerGuard extends ThrottlerGuard {
  protected override setResponseHeader(
    res: Record<string, unknown>,
    name: string,
    value: string | number,
  ): void {
    super.setResponseHeader(res, name.startsWith('Retry-After') ? 'Retry-After' : name, value);
  }
}

/**
 * Applies the stricter `AUTH_RATE_LIMIT_MAX` budget to a route (login, register). A marker
 * instead of `@Throttle({ limit })` because the limit comes from the config, which is not
 * available when a decorator runs.
 */
export const AuthRateLimit = (): MethodDecorator & ClassDecorator =>
  SetMetadata(AUTH_RATE_LIMIT, true);

// Two throttlers: `default` is one bucket per IP across every route (the global limit), `auth` is
// one bucket per IP and route, applied only where @AuthRateLimit() is set, on top of the global one.
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [AppConfig, Reflector],
      useFactory: (config: AppConfig, reflector: Reflector) => {
        const ttl = config.rateLimit.ttlSeconds * 1000;
        const isAuthRoute = (context: ExecutionContext): boolean =>
          reflector.getAllAndOverride<boolean | undefined>(AUTH_RATE_LIMIT, [
            context.getHandler(),
            context.getClass(),
          ]) === true;
        return {
          // The library's own text names its exception class.
          errorMessage: 'Too many requests, try again later',
          throttlers: [
            {
              name: 'default',
              ttl,
              limit: config.rateLimit.limit,
              // The default key includes the route; the global limit must not.
              generateKey: (_context, tracker, name) => sha256(`${name}-${tracker}`),
            },
            {
              name: 'auth',
              ttl,
              limit: config.rateLimit.authLimit,
              skipIf: (context) => !isAuthRoute(context),
            },
          ],
        };
      },
    }),
  ],
  // The key is the client IP, so behind a proxy TRUST_PROXY must be set or everyone shares one bucket.
  // Counters live in memory: with more than one instance, use a shared storage.
  providers: [{ provide: APP_GUARD, useClass: RetryAfterThrottlerGuard }],
})
export class RateLimitModule {}
