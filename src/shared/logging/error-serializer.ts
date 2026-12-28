// pino's default `err` serializer copies every enumerable property of an error. A driver or HTTP
// client error carries its request config (Authorization header, connection string), so the log
// would print credentials. This keeps an allow-list instead.
import type { LogFn, Logger } from 'pino';

const MAX_CAUSE_DEPTH = 3;

// scheme://user:password@host: the password runs to the last "@" of the token, so an unencoded
// "@" or "/" inside it cannot leave a tail behind. Over-masking beats leaking.
const URL_CREDENTIALS = /([a-z][a-z0-9+.-]*:\/\/[^\s:/@]*):\S*@/gi;

function maskCredentials(text: string): string {
  return text.replaceAll(URL_CREDENTIALS, '$1:***@');
}

interface ErrorLike {
  type?: unknown;
  message: string;
  stack?: unknown;
  code?: unknown;
  cause?: unknown;
}

// pino hands a custom `err` serializer the output of its own standard one (a plain object that
// already folds the causes into `message` and `stack`), not the Error. Both shapes are accepted.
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
  return serializeAt(value, 0);
}

/**
 * pino takes the log line's `msg` from the raw error before any serializer runs, so a connection
 * URL in the message would reappear in `msg`. This hook sets that message explicitly, masked.
 */
export function maskErrorMessage(this: Logger, args: Parameters<LogFn>, method: LogFn): void {
  const [first, second] = args as unknown[];
  const error = first instanceof Error ? first : (first as { err?: unknown } | null)?.err;
  if (second === undefined && error instanceof Error) {
    method.apply(this, [first, maskCredentials(error.message)] as unknown as Parameters<LogFn>);
    return;
  }
  method.apply(this, args);
}
