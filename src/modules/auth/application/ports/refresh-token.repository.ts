import type { RefreshToken } from '../../domain/refresh-token.js';

/**
 * `spend` and `revokeFamily` run inside `UnitOfWork.run` and exclude each other per family until
 * that unit ends. A revocation therefore sees every token a rotation inserted, and a rotation
 * never adds a token to a family that was just revoked.
 */
export abstract class RefreshTokenRepository {
  abstract findByHash(tokenHash: string): Promise<RefreshToken | undefined>;
  abstract add(token: RefreshToken): Promise<void>;
  /** Marks the token as used. `false` means it was already spent or revoked: only one caller wins. */
  abstract spend(token: RefreshToken, at: Date): Promise<boolean>;
  abstract revokeFamily(familyId: string, at: Date): Promise<void>;
}
