import { type ExecutionContext, createParamDecorator } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import type { AuthenticatedUser } from '../application/ports/access-token.service.js';

/** A request after `AuthGuard` ran. `user` is missing only on a `@Public()` route. */
export type GuardedRequest = IncomingMessage & { user?: AuthenticatedUser };

/** Injects the `AuthenticatedUser` of the request: `list(@CurrentUser() user: AuthenticatedUser)`. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser => {
    const { user } = context.switchToHttp().getRequest<GuardedRequest>();
    // Failing loudly beats handing `undefined` to a handler that filters rows by user id.
    if (user === undefined) throw new Error('@CurrentUser() cannot be used on a @Public() route');
    return user;
  },
);
