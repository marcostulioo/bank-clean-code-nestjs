import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/database/prisma.service.js';
import { RefreshTokenRepository } from '../application/ports/refresh-token.repository.js';
import { RefreshToken } from '../domain/refresh-token.js';

@Injectable()
export class PrismaRefreshTokenRepository extends RefreshTokenRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async findByHash(tokenHash: string): Promise<RefreshToken | undefined> {
    const row = await this.prisma.client.refreshToken.findUnique({ where: { tokenHash } });
    return row === null
      ? undefined
      : new RefreshToken(row.id, row.userId, row.familyId, row.tokenHash, row.expiresAt);
  }

  async add({ id, userId, familyId, tokenHash, expiresAt }: RefreshToken): Promise<void> {
    await this.prisma.client.refreshToken.create({
      data: { id, userId, familyId, tokenHash, expiresAt },
    });
  }

  async spend(token: RefreshToken, at: Date): Promise<boolean> {
    await this.lockFamily(token.familyId);
    const { count } = await this.prisma.transaction.refreshToken.updateMany({
      where: { id: token.id, usedAt: null, revokedAt: null },
      data: { usedAt: at },
    });
    return count === 1;
  }

  async revokeFamily(familyId: string, at: Date): Promise<void> {
    await this.lockFamily(familyId);
    await this.prisma.transaction.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: at },
    });
  }

  /**
   * Serialises rotation and revocation of one family until the unit of work ends.
   *
   * Row locks are not enough under READ COMMITTED. A revocation that waits for the row a rotation
   * is spending continues, once that commits, with the rows its own snapshot had listed: the
   * successor inserted meanwhile is not among them and would stay alive after a logout. The lock
   * is a statement of its own, so the update after it takes a fresh snapshot.
   *
   * An advisory lock needs no family table and no row that a cleanup job could delete. Two families
   * whose ids hash alike only wait for each other.
   */
  private async lockFamily(familyId: string): Promise<void> {
    const key = `refresh_token_family:${familyId}`;
    await this.prisma.transaction
      .$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }
}
