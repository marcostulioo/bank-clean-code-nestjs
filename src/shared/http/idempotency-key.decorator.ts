import { type ExecutionContext, createParamDecorator } from '@nestjs/common';
import { ApiHeader } from '@nestjs/swagger';
import type { IncomingMessage } from 'node:http';
import { RequestValidationError } from './zod-types.js';

const HEADER = 'Idempotency-Key';
const VALID_KEY = /^[A-Za-z0-9_-]{8,64}$/;

/** Set to `true` on a response that repeats an earlier one instead of doing the work again. */
export const IDEMPOTENCY_REPLAYED_HEADER = 'Idempotency-Replayed';

/** Injects the `Idempotency-Key` of the request, and answers 400 when it is missing or malformed. */
export const IdempotencyKey = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const { headers } = context.switchToHttp().getRequest<IncomingMessage>();
  // Node joins a repeated header with ", ", which the pattern refuses.
  const key = headers['idempotency-key'];
  if (typeof key === 'string' && VALID_KEY.test(key)) return key;
  throw new RequestValidationError([
    { path: HEADER, message: 'must have 8 to 64 characters of A-Z a-z 0-9 _ -' },
  ]);
});

/** Documents the header, which OpenAPI cannot learn from a parameter decorator. */
export const ApiIdempotencyKey = (): MethodDecorator =>
  ApiHeader({
    name: HEADER,
    required: true,
    description: 'Identifies this request. Retry with the same key and it takes effect only once.',
    schema: { type: 'string', pattern: VALID_KEY.source },
  });
