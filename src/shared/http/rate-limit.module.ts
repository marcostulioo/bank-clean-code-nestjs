import { Module, SetMetadata } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppConfig } from '../config/app-config.js';

export const AUTH_RATE_LIMIT = 'AUTH_RATE_LIMIT';

/**
 * Applies the stricter `AUTH_RATE_LIMIT_MAX` budget to a route (login, register). A marker
 * instead of `@Throttle({ limit })` because the limit comes from the config, which is not
 * available when a decorator runs.
 */
export const AuthRateLimit = (): MethodDecorator & ClassDecorator =>
  SetMetadata(AUTH_RATE_LIMIT, true);

// One throttler whose limit depends on the route, rather than a second named one: a named
// throttler answers with `Retry-After-auth`, and clients look for `Retry-After`.
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [AppConfig, Reflector],
      useFactory: (config: AppConfig, reflector: Reflector) => ({
        throttlers: [
          {
            name: 'default',
            ttl: config.rateLimit.ttlSeconds * 1000,
            limit: (context) =>
              reflector.getAllAndOverride<boolean | undefined>(AUTH_RATE_LIMIT, [
                context.getHandler(),
                context.getClass(),
              ])
                ? config.rateLimit.authLimit
                : config.rateLimit.limit,
          },
        ],
      }),
    }),
  ],
  // The key is the client IP, so behind a proxy TRUST_PROXY must be set or everyone shares one bucket.
  // Counters live in memory: with more than one instance, use a shared storage.
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class RateLimitModule {}
