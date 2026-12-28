import { Module } from '@nestjs/common';
import { Clock } from '../../shared/application/clock.js';
import { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { provideUseCase } from '../../shared/nest/provide-use-case.js';
import { CloseAccount } from './application/close-account.use-case.js';
import { GetAccount } from './application/get-account.use-case.js';
import { ListAccounts } from './application/list-accounts.use-case.js';
import { OpenAccount } from './application/open-account.use-case.js';
import { AccountRepository } from './application/ports/account.repository.js';
import { AccountsController } from './http/accounts.controller.js';
import { PrismaAccountRepository } from './infra/prisma-account.repository.js';

@Module({
  controllers: [AccountsController],
  providers: [
    { provide: AccountRepository, useClass: PrismaAccountRepository },
    provideUseCase(OpenAccount, [AccountRepository, Clock]),
    provideUseCase(ListAccounts, [AccountRepository]),
    provideUseCase(GetAccount, [AccountRepository]),
    provideUseCase(CloseAccount, [UnitOfWork, AccountRepository, Clock]),
  ],
  // The transactions module locks and saves accounts through the same repository.
  exports: [AccountRepository],
})
export class AccountsModule {}
