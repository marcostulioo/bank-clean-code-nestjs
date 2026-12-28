import { type AccountRepository, requireOwnedAccount } from '../../accounts/contract.js';
import type { StatementPage, StatementQuery, StatementRequest } from './ports/statement.query.js';

export class GetStatement {
  constructor(
    private readonly accounts: AccountRepository,
    private readonly statements: StatementQuery,
  ) {}

  async execute({
    userId,
    ...request
  }: StatementRequest & { userId: string }): Promise<StatementPage> {
    requireOwnedAccount(await this.accounts.findById(request.accountId), userId);
    return this.statements.page(request);
  }
}
