import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { type AuthenticatedUser, CurrentUser } from '../../auth/index.js';
import { CloseAccount } from '../application/close-account.use-case.js';
import { GetAccount } from '../application/get-account.use-case.js';
import { ListAccounts } from '../application/list-accounts.use-case.js';
import { OpenAccount } from '../application/open-account.use-case.js';
import type { Account } from '../domain/account.js';
import {
  type AccountListResponse,
  type AccountResponse,
  accountIdSchema,
  accountListResponseSchema,
  accountResponseSchema,
} from './accounts.schemas.js';

// No `@Public()`: every route needs a token, and the caller only ever sees their own accounts.
@ApiBearerAuth()
@Controller('accounts')
export class AccountsController {
  constructor(
    private readonly openAccount: OpenAccount,
    private readonly listAccounts: ListAccounts,
    private readonly getAccount: GetAccount,
    private readonly closeAccount: CloseAccount,
  ) {}

  @Post()
  @ApiCreatedResponse({ standardSchema: accountResponseSchema })
  async postAccount(@CurrentUser() user: AuthenticatedUser): Promise<AccountResponse> {
    return toResponse(await this.openAccount.execute(user.id));
  }

  @Get()
  @ApiOkResponse({ standardSchema: accountListResponseSchema })
  async getAccounts(@CurrentUser() user: AuthenticatedUser): Promise<AccountListResponse> {
    return { items: (await this.listAccounts.execute(user.id)).map(toResponse) };
  }

  @Get(':id')
  @ApiOkResponse({ standardSchema: accountResponseSchema })
  async getOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: accountIdSchema }) id: string,
  ): Promise<AccountResponse> {
    return toResponse(await this.getAccount.execute({ accountId: id, userId: user.id }));
  }

  @Post(':id/close')
  @HttpCode(200)
  @ApiOkResponse({ standardSchema: accountResponseSchema })
  async postClose(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: accountIdSchema }) id: string,
  ): Promise<AccountResponse> {
    return toResponse(await this.closeAccount.execute({ accountId: id, userId: user.id }));
  }
}

function toResponse(account: Account): AccountResponse {
  const { id, status, balanceCents, createdAt, closedAt } = account.snapshot();
  return {
    id,
    status,
    // Exact: the entity caps a balance at Number.MAX_SAFE_INTEGER.
    balanceInCents: Number(balanceCents),
    createdAt: createdAt.toISOString(),
    closedAt: closedAt?.toISOString() ?? null,
  };
}
