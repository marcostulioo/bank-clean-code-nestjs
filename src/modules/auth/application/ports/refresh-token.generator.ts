export interface GeneratedRefreshToken {
  /** Goes to the client once and is never stored or logged. */
  readonly token: string;
  /** What the database keeps: a leaked table holds no usable token. */
  readonly tokenHash: string;
}

export abstract class RefreshTokenGenerator {
  abstract readonly ttlSeconds: number;
  abstract generate(): GeneratedRefreshToken;
  abstract hash(token: string): string;
}
