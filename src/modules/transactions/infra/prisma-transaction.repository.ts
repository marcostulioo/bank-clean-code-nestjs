import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/database/prisma.service.js';
import { TransactionRepository } from '../application/ports/transaction.repository.js';
import type { EntryDirection, Transaction } from '../domain/transaction.js';

@Injectable()
export class PrismaTransactionRepository extends TransactionRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async add(transaction: Transaction): Promise<void> {
    const { id, type, createdAt, entries } = transaction;
    const accountOn = (side: EntryDirection): string | null =>
      entries.find(({ direction }) => direction === side)?.accountId ?? null;
    // `transaction`, not `client`: outside a unit the ledger could commit without the balances.
    const database = this.prisma.transaction;
    await database.transaction.create({
      data: {
        id,
        type,
        createdAt,
        sourceAccountId: accountOn('debit'),
        destinationAccountId: accountOn('credit'),
      },
    });
    // The database numbers the entries here (`sequence`), while this unit holds the lock on their
    // accounts. The next writer of an account takes its number only after this unit has ended, so
    // for one account the numbers follow the balances, and a smaller number never becomes visible
    // after a larger one. The statement cursor depends on both. Across accounts there is no order.
    // The sequence must keep `CACHE 1`: with more, each connection numbers from its own block.
    await database.ledgerEntry.createMany({
      data: entries.map((entry) => ({ ...entry, transactionId: id })),
    });
  }
}
