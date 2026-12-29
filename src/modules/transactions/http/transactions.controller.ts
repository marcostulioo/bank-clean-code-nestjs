import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import type { ServerResponse } from 'node:http';
import { Idempotency } from '../../../shared/application/idempotency.js';
import {
  ApiIdempotencyKey,
  IDEMPOTENCY_REPLAYED_HEADER,
  IdempotencyKey,
} from '../../../shared/http/idempotency-key.decorator.js';
import { accountIdSchema } from '../../accounts/index.js';
import { type AuthenticatedUser, CurrentUser } from '../../auth/index.js';
import { Deposit } from '../application/deposit.use-case.js';
import { GetStatement } from '../application/get-statement.use-case.js';
import type { StatementLine } from '../application/ports/statement.query.js';
import { Transfer } from '../application/transfer.use-case.js';
import { Withdraw } from '../application/withdraw.use-case.js';
import type { Transaction } from '../domain/transaction.js';
import {
  type AmountBody,
  type MovementResponse,
  type StatementQueryParams,
  type StatementResponse,
  type TransferBody,
  amountBodySchema,
  depositResponseSchema,
  encodeCursor,
  statementQuerySchema,
  statementResponseSchema,
  transferBodySchema,
  transferResponseSchema,
  withdrawalResponseSchema,
} from './transactions.schemas.js';

// No `@Public()`: every route needs a token, and `:id` must be an account of the caller.
@ApiBearerAuth()
@Controller('accounts/:id')
export class TransactionsController {
  constructor(
    private readonly idempotency: Idempotency,
    private readonly deposit: Deposit,
    private readonly withdraw: Withdraw,
    private readonly transfer: Transfer,
    private readonly getStatement: GetStatement,
  ) {}

  @Post('deposits')
  @ApiIdempotencyKey()
  @ApiCreatedResponse({ standardSchema: depositResponseSchema })
  postDeposit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: accountIdSchema }) accountId: string,
    @IdempotencyKey() key: string,
    @Body({ schema: amountBodySchema }) { amountInCents }: AmountBody,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<MovementResponse> {
    return this.once(
      { userId: user.id, key, request: ['deposit', accountId, amountInCents] },
      res,
      async () => {
        const amountCents = BigInt(amountInCents);
        const input = { accountId, userId: user.id, amountCents };
        return toMovementResponse(await this.deposit.execute(input), accountId);
      },
    );
  }

  @Post('withdrawals')
  @ApiIdempotencyKey()
  @ApiCreatedResponse({ standardSchema: withdrawalResponseSchema })
  postWithdrawal(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: accountIdSchema }) accountId: string,
    @IdempotencyKey() key: string,
    @Body({ schema: amountBodySchema }) { amountInCents }: AmountBody,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<MovementResponse> {
    return this.once(
      { userId: user.id, key, request: ['withdrawal', accountId, amountInCents] },
      res,
      async () => {
        const amountCents = BigInt(amountInCents);
        const input = { accountId, userId: user.id, amountCents };
        return toMovementResponse(await this.withdraw.execute(input), accountId);
      },
    );
  }

  @Post('transfers')
  @ApiIdempotencyKey()
  @ApiCreatedResponse({ standardSchema: transferResponseSchema })
  postTransfer(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: accountIdSchema }) accountId: string,
    @IdempotencyKey() key: string,
    @Body({ schema: transferBodySchema }) { destinationAccountId, amountInCents }: TransferBody,
    @Res({ passthrough: true }) res: ServerResponse,
  ): Promise<MovementResponse> {
    return this.once(
      {
        userId: user.id,
        key,
        request: ['transfer', accountId, destinationAccountId, amountInCents],
      },
      res,
      async () => {
        const amountCents = BigInt(amountInCents);
        const input = { accountId, userId: user.id, destinationAccountId, amountCents };
        return toMovementResponse(await this.transfer.execute(input), accountId);
      },
    );
  }

  @Get('statement')
  @ApiOkResponse({ standardSchema: statementResponseSchema })
  async getPage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', { schema: accountIdSchema }) accountId: string,
    @Query({ schema: statementQuerySchema }) { limit, cursor }: StatementQueryParams,
  ): Promise<StatementResponse> {
    const { lines, nextBefore } = await this.getStatement.execute({
      accountId,
      userId: user.id,
      limit,
      before: cursor,
    });
    return {
      items: lines.map(toStatementItem),
      nextCursor: nextBefore === null ? null : encodeCursor(nextBefore),
    };
  }

  /**
   * Runs a movement once per key. `request` lists what makes two requests the same one, from the
   * validated values: a field left out would let one key stand for two different movements. Only a
   * success is stored, and every success is a 201, so the status needs no storing.
   */
  private async once(
    call: { userId: string; key: string; request: readonly (string | number)[] },
    res: ServerResponse,
    work: () => Promise<MovementResponse>,
  ): Promise<MovementResponse> {
    const { userId, key, request } = call;
    const { value, replayed } = await this.idempotency.run(
      { userId, key, fingerprint: JSON.stringify(request) },
      work,
    );
    if (replayed) res.setHeader(IDEMPOTENCY_REPLAYED_HEADER, 'true');
    return value;
  }
}

// Numbers are exact: the domain caps amounts and balances at Number.MAX_SAFE_INTEGER.

/** Seen from the account in the path. The balance of the other side is not the caller's to know. */
function toMovementResponse(transaction: Transaction, accountId: string): MovementResponse {
  const { amountCents, balanceAfterCents } = transaction.entryOf(accountId);
  return {
    transactionId: transaction.id,
    type: transaction.type,
    accountId,
    amountInCents: Number(amountCents),
    balanceAfterInCents: Number(balanceAfterCents),
    counterpartyAccountId: transaction.counterpartyOf(accountId),
    createdAt: transaction.createdAt.toISOString(),
  };
}

function toStatementItem(line: StatementLine): StatementResponse['items'][number] {
  return {
    entryId: line.entryId,
    transactionId: line.transactionId,
    type: line.type,
    direction: line.direction,
    amountInCents: Number(line.amountCents),
    balanceAfterInCents: Number(line.balanceAfterCents),
    counterpartyAccountId: line.counterpartyAccountId,
    createdAt: line.createdAt.toISOString(),
  };
}
