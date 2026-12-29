import { Module } from '@nestjs/common';
import { Clock } from '../../shared/application/clock.js';
import { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { provideUseCase } from '../../shared/nest/provide-use-case.js';
import { AccountRepository } from '../accounts/contract.js';
import { AccountsModule } from '../accounts/index.js';
import { Deposit } from './application/deposit.use-case.js';
import { GetStatement } from './application/get-statement.use-case.js';
import { StatementQuery } from './application/ports/statement.query.js';
import { TransactionRepository } from './application/ports/transaction.repository.js';
import { Transfer } from './application/transfer.use-case.js';
import { Withdraw } from './application/withdraw.use-case.js';
import { TransactionsController } from './http/transactions.controller.js';
import { PrismaStatementQuery } from './infra/prisma-statement.query.js';
import { PrismaTransactionRepository } from './infra/prisma-transaction.repository.js';

@Module({
  imports: [AccountsModule],
  controllers: [TransactionsController],
  providers: [
    { provide: TransactionRepository, useClass: PrismaTransactionRepository },
    { provide: StatementQuery, useClass: PrismaStatementQuery },
    provideUseCase(Deposit, [UnitOfWork, AccountRepository, TransactionRepository, Clock]),
    provideUseCase(Withdraw, [UnitOfWork, AccountRepository, TransactionRepository, Clock]),
    provideUseCase(Transfer, [UnitOfWork, AccountRepository, TransactionRepository, Clock]),
    provideUseCase(GetStatement, [AccountRepository, StatementQuery]),
  ],
})
export class TransactionsModule {}
