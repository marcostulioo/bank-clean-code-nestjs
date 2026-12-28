import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const REQUEST_ID_HEADER = 'X-Request-Id';

// A client-supplied id ends up in logs and response headers, so only a safe, bounded shape is kept.
const VALID_REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

export function resolveRequestId(incoming: string | string[] | undefined): string {
  return typeof incoming === 'string' && VALID_REQUEST_ID.test(incoming) ? incoming : randomUUID();
}

/**
 * Runs before everything else (body parser, CORS, throttling) so even a rejected request has an id.
 * `req.id` is the field pino-http reads, which keeps the log line and the response in step.
 */
export function requestIdMiddleware(
  req: IncomingMessage & { id?: unknown },
  res: ServerResponse,
  next: () => void,
): void {
  const id = resolveRequestId(req.headers['x-request-id']);
  req.id = id;
  res.setHeader(REQUEST_ID_HEADER, id);
  next();
}

export function requestIdOf(res: ServerResponse): string {
  const header = res.getHeader(REQUEST_ID_HEADER);
  return typeof header === 'string' ? header : randomUUID();
}
