/** Who is calling, as proved by the access token. */
export interface AuthenticatedUser {
  readonly id: string;
}

export interface IssuedAccessToken {
  readonly token: string;
  readonly expiresInSeconds: number;
}

export abstract class AccessTokenService {
  abstract issue(userId: string): Promise<IssuedAccessToken>;
  /** Throws `InvalidAccessTokenError` unless the token is authentic, current and meant for this API. */
  abstract verify(token: string): Promise<AuthenticatedUser>;
}
