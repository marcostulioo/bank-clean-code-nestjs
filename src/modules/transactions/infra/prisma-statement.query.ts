import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/database/prisma.service.js';
import {
  type StatementPage,
  StatementQuery,
  type StatementRequest,
} from '../application/ports/statement.query.js';

@Injectable()
export class PrismaStatementQuery extends StatementQuery {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async page({ accountId, limit, before }: StatementRequest): Promise<StatementPage> {
    const rows = await this.prisma.client.ledgerEntry.findMany({
      // Older than the cursor, not "skip N": an entry written between two pages shifts nothing.
      where: { accountId, ...(before === undefined ? {} : { sequence: { lt: before } }) },
      orderBy: { sequence: 'desc' },
      // One more than asked, to know whether there is a next page.
      take: limit + 1,
      include: { transaction: true },
    });
    const page = rows.slice(0, limit);
    return {
      lines: page.map(({ transaction, ...entry }) => ({
        entryId: entry.id,
        transactionId: transaction.id,
        type: transaction.type,
        direction: entry.direction,
        amountCents: entry.amountCents,
        balanceAfterCents: entry.balanceAfterCents,
        counterpartyAccountId:
          entry.direction === 'debit'
            ? transaction.destinationAccountId
            : transaction.sourceAccountId,
        createdAt: transaction.createdAt,
      })),
      nextBefore: rows.length > limit ? (page.at(-1)?.sequence ?? null) : null,
    };
  }
}
