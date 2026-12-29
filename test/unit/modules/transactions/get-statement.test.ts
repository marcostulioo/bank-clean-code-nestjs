import { beforeEach, describe, expect, it } from 'vitest';
import { GetStatement } from '../../../../src/modules/transactions/application/get-statement.use-case.js';
import {
  type StatementPage,
  StatementQuery,
  type StatementRequest,
} from '../../../../src/modules/transactions/application/ports/statement.query.js';
import { ANA, ANA_ACCOUNT, BRUNO, MISSING, TransactionsFixture } from './transactions-fixture.js';

const PAGE: StatementPage = { lines: [], nextBefore: 7n };

class RecordingStatementQuery extends StatementQuery {
  readonly requests: StatementRequest[] = [];

  page(request: StatementRequest): Promise<StatementPage> {
    this.requests.push(request);
    return Promise.resolve(PAGE);
  }
}

describe('GetStatement', () => {
  let fixture: TransactionsFixture;
  let statements: RecordingStatementQuery;
  let getStatement: GetStatement;

  beforeEach(async () => {
    fixture = new TransactionsFixture();
    await fixture.open(ANA_ACCOUNT, ANA, 0n);
    statements = new RecordingStatementQuery();
    getStatement = new GetStatement(fixture.accounts, statements);
  });

  const page = { limit: 20, before: 9n };

  it('returns the page of an account of the caller, closed or not', async () => {
    const request = { accountId: ANA_ACCOUNT, userId: ANA, ...page };
    expect(await getStatement.execute(request)).toBe(PAGE);
    await fixture.close(ANA_ACCOUNT);
    expect(await getStatement.execute(request)).toBe(PAGE);
    expect(statements.requests).toEqual([
      { accountId: ANA_ACCOUNT, ...page },
      { accountId: ANA_ACCOUNT, ...page },
    ]);
  });

  it.each([
    ['another user account', { accountId: ANA_ACCOUNT, userId: BRUNO }],
    ['an unknown account', { accountId: MISSING, userId: ANA }],
  ])('answers ACCOUNT_NOT_FOUND for %s and reads no entry', async (_name, who) => {
    await expect(getStatement.execute({ ...who, ...page })).rejects.toMatchObject({
      code: 'ACCOUNT_NOT_FOUND',
    });
    expect(statements.requests).toEqual([]);
  });
});
