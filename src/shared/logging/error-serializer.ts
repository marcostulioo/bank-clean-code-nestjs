// pino's default `err` serializer copies every enumerable property of an error. A driver or HTTP
// client error carries its request config (Authorization header, connection string), so the log
// would print credentials. This keeps an allow-list instead.
import type { LogFn, Logger } from 'pino';

const MAX_CAUSE_DEPTH = 3;

// Every quantifier below is bounded: this runs on each logged string, and an unbounded one
// backtracks quadratically on a long input with no match.
//
// scheme://userinfo@host, where userinfo runs to the last "@" of the token. A password may hold
// ":", "/", "#", "?" and "@", and a username "@" or "/", so the userinfo is split at its first ":".
// For http(s) a "/", "?" or "#" in it means the "@" belongs to the path, not to credentials.
const URL_USERINFO = /\b([a-z][a-z0-9+.-]{0,30}:\/\/)(\S{0,1024})@/gi;
// password=..., "password": "...", ?sslpassword=..., &access_token=...: a query string, a key/value
// connection string or JSON. The value is quoted (an unclosed quote runs to the end) or runs to
// the next space or "&". Over-masking beats leaking.
const SECRET_PAIR =
  /\b([\w.-]{0,64}(?:password|passwd|pwd|secret|token|api[_-]?key)(?:["']\s*:|\s*=)\s*)("[^"]*"?|'[^']*'?|[^\s&]+)/gi;

function maskUserinfo(match: string, scheme: string, userinfo: string): string {
  const separator = userinfo.indexOf(':');
  if (separator < 0) return match;
  if (/^https?:\/\/$/i.test(scheme) && /[/?#]/.test(userinfo)) return match;
  return `${scheme}${userinfo.slice(0, separator)}:***@`;
}

export function maskCredentials(text: string): string {
  return text.replaceAll(URL_USERINFO, maskUserinfo).replaceAll(SECRET_PAIR, '$1***');
}

interface ErrorLike {
  type?: unknown;
  message: string;
  stack?: unknown;
  code?: unknown;
  cause?: unknown;
}

function isErrorLike(value: unknown): value is ErrorLike {
  return (
    value instanceof Error ||
    (typeof value === 'object' &&
      value !== null &&
      typeof (value as { message?: unknown }).message === 'string')
  );
}

function typeOf(value: ErrorLike): string {
  if (value instanceof Error) return value.constructor.name || value.name;
  return typeof value.type === 'string' ? value.type : 'Error';
}

function serializeAt(value: unknown, depth: number): Record<string, unknown> {
  if (!isErrorLike(value)) {
    return typeof value === 'string'
      ? { type: 'string', message: maskCredentials(value) }
      : { type: typeof value };
  }
  const { code, cause, stack } = value;
  return {
    type: typeOf(value),
    message: maskCredentials(value.message),
    ...(typeof stack === 'string' ? { stack: maskCredentials(stack) } : {}),
    ...(typeof code === 'string' || typeof code === 'number' ? { code } : {}),
    ...(cause === undefined || depth >= MAX_CAUSE_DEPTH
      ? {}
      : { cause: serializeAt(cause, depth + 1) }),
  };
}

/** Keeps `type`, `message`, `stack`, `code` and the same fields of `cause`, to a small depth. */
export function serializeError(value: unknown): Record<string, unknown> {
  return serializeAt(originalError(value), 0);
}

// pino hands a custom `err` serializer the output of its own standard one: a plain object that
// folds the causes into `message` and `stack` and drops the `code` of every cause, but keeps the
// original error in `raw`. Unwrapped once, and only from such a plain object: an application
// error may have a `raw` property of its own, and a circular `raw` must not recurse.
function originalError(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || value instanceof Error) return value;
  const { raw } = value as { raw?: unknown };
  return raw instanceof Error ? raw : value;
}

/**
 * pino takes the line's `msg` from the raw error and from plain string arguments before any
 * serializer runs, so a connection URL there would reach the log. This hook masks every string
 * argument and sets the message of a logged error explicitly, masked.
 */
export function maskLogArguments(this: Logger, args: Parameters<LogFn>, method: LogFn): void {
  const masked = (args as unknown[]).map((arg) =>
    typeof arg === 'string' ? maskCredentials(arg) : arg,
  );
  const [first, second] = masked;
  const error = first instanceof Error ? first : (first as { err?: unknown } | null)?.err;
  const hasOwnMessage = typeof first === 'object' && first !== null && 'msg' in first;
  if (second === undefined && !hasOwnMessage && error instanceof Error) {
    masked[1] = maskCredentials(error.message);
  }
  method.apply(this, masked as unknown as Parameters<LogFn>);
}
