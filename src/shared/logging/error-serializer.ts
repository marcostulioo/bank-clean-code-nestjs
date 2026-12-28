// pino's default `err` serializer copies every enumerable property of an error. A driver or HTTP
// client error carries its request config (Authorization header, connection string), so the log
// would print credentials. This keeps an allow-list instead.
import type { LogFn, Logger } from 'pino';

const MAX_CAUSE_DEPTH = 3;

// scheme://user:password@host. The user may hold an unencoded "@" and the password anything up to
// the last "@" of the token (":", "/", "#", "?", "@"). Over-masking beats leaking.
const URL_CREDENTIALS = /([a-z][a-z0-9+.-]*:\/\/[^\s:/]*):\S*@/gi;
// password=..., ?sslpassword=..., &access_token=...: a query string or a key/value connection
// string. The value is quoted or runs to the next separator.
const SECRET_PAIR =
  /\b([\w.-]*(?:password|passwd|pwd|secret|token|api[_-]?key))=('[^']*'|"[^"]*"|[^&\s'"]+)/gi;

export function maskCredentials(text: string): string {
  return text.replaceAll(URL_CREDENTIALS, '$1:***@').replaceAll(SECRET_PAIR, '$1=***');
}

interface ErrorLike {
  type?: unknown;
  message: string;
  stack?: unknown;
  code?: unknown;
  cause?: unknown;
  raw?: unknown;
}

// pino hands a custom `err` serializer the output of its own standard one: a plain object that
// folds the causes into `message` and `stack` and drops the `code` of every cause. That object
// keeps the original error in `raw`, which is what is serialized here.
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
  if (value.raw instanceof Error) return serializeAt(value.raw, depth);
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
  return serializeAt(value, 0);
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
