import { Injectable } from '@nestjs/common';
import { Prisma, type Account as AccountRow } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../shared/database/prisma.service.js';
import { AccountRepository } from '../application/ports/account.repository.js';
import { Account } from '../domain/account.js';
import { OwnerNotFoundError } from '../domain/errors.js';

/** What `SELECT ... FOR UPDATE` returns: the column names of the table, not Prisma's field names. */
interface LockedRow {
  id: string;
  owner_id: string;
  status: AccountRow['status'];
  balance_cents: bigint;
  created_at: Date;
  closed_at: Date | null;
}

@Injectable()
export class PrismaAccountRepository extends AccountRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async add(account: Account): Promise<void> {
    const { id, ownerId, status, balanceCents, createdAt, closedAt } = account.snapshot();
    try {
      await this.prisma.client.account.create({
        data: { id, ownerId, status, balanceCents, createdAt, closedAt },
      });
    } catch (error) {
      if (isOwnerForeignKeyViolation(error)) throw new OwnerNotFoundError();
      throw error;
    }
  }

  async save(account: Account): Promise<void> {
    const { id, status, balanceCents, closedAt } = account.snapshot();
    // `transaction`: a save outside a unit would follow an unlocked read and lose concurrent updates.
    const { count } = await this.prisma.transaction.account.updateMany({
      where: { id },
      data: { status, balanceCents, closedAt },
    });
    if (count !== 1) throw new Error(`Account ${id} does not exist, so it cannot be saved`);
  }

  async findById(id: string): Promise<Account | undefined> {
    const row = await this.prisma.client.account.findUnique({ where: { id } });
    return row === null ? undefined : Account.restore(row);
  }

  async findByOwner(ownerId: string): Promise<Account[]> {
    const rows = await this.prisma.client.account.findMany({
      where: { ownerId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => Account.restore(row));
  }

  async lockByIds(ids: string[]): Promise<Account[]> {
    // `transaction`, not `client`: outside a unit the lock would be released as soon as it is taken.
    const database = this.prisma.transaction;
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    // One statement. ORDER BY makes Postgres lock in ascending id order (LockRows sits above the
    // sort), the same order every caller uses, so two units cannot wait for each other.
    const rows = await database.$queryRaw<LockedRow[]>(Prisma.sql`
      SELECT id, owner_id, status, balance_cents, created_at, closed_at
      FROM accounts
      WHERE id = ANY(${unique}::uuid[])
      ORDER BY id
      FOR UPDATE`);
    return rows.map((row) =>
      Account.restore({
        id: row.id,
        ownerId: row.owner_id,
        status: row.status,
        balanceCents: row.balance_cents,
        createdAt: row.created_at,
        closedAt: row.closed_at,
      }),
    );
  }
}

const FOREIGN_KEY_VIOLATION = 'P2003';
const OWNER_CONSTRAINT = 'accounts_owner_id_fkey';

/** Only the owner column: any other foreign key error is a bug and must stay a 500. */
function isOwnerForeignKeyViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === FOREIGN_KEY_VIOLATION &&
    JSON.stringify(error.meta ?? {}).includes(OWNER_CONSTRAINT)
  );
}
