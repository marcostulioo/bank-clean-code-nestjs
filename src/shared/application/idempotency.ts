import { DomainError, type ErrorKind } from '../domain/domain-error.js';

export type JsonValue =
  string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type JsonObject = Readonly<Record<string, JsonValue>>;

export class IdempotencyKeyReusedError extends DomainError {
  readonly code = 'IDEMPOTENCY_KEY_REUSED';
  readonly kind: ErrorKind = 'rule_violation';

  constructor() {
    super('This idempotency key was already used for a different request');
  }
}

export interface IdempotentRequest {
  /** Keys belong to a user: another user's request with the same key never meets this one. */
  readonly userId: string;
  readonly key: string;
  /**
   * Everything that makes two requests the same one: the operation, the resource in the path and
   * the validated body. Build it from parsed values, so another spelling of the same request (an
   * uppercase id, another key order) gives the same text.
   */
  readonly fingerprint: string;
}

/**
 * Runs `work` once per key, however often the client sends the request.
 *
 * - It opens the unit of work, and `work` joins it: the effects and the key commit together or not
 *   at all. A request that failed stores nothing, so its key can be used again.
 * - A repeated request returns the stored value, with the same JSON text as the first, without
 *   running `work`: also after the state it describes has changed.
 * - A duplicate that arrives while the first is running waits for it.
 * - The same key with another fingerprint throws `IdempotencyKeyReusedError`.
 */
export abstract class Idempotency {
  abstract run<T extends JsonObject>(
    request: IdempotentRequest,
    work: () => Promise<T>,
  ): Promise<{ value: T; replayed: boolean }>;
}
