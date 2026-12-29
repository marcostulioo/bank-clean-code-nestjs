# Bank API: a NestJS base that AI agents can extend safely

A base project for REST APIs with NestJS, PostgreSQL and Clean Architecture, made to be developed
with AI coding agents. Generating code is cheap; knowing that it is right is not. So the rules of the
project are checks that fail, not advice: layer boundaries, types, tests against a real database and
mutation testing, all behind `npm run verify`.

A small bank is the example, because moving money brings the hard parts with it: concurrency,
transactions, retries and ownership. Version 1 of this project (2022) got them wrong with its tests
passing. [What it got wrong, and the test that covers each defect now](#what-version-1-got-wrong).

## Demo

| All routes                                                                                                 | One operation                                                                                                                |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| ![Swagger UI listing the auth, accounts, transactions and health routes](docs/images/swagger-overview.png) | ![The transfer route, with its required Idempotency-Key header, request body and response](docs/images/swagger-transfer.png) |

The same transfer sent twice with one `Idempotency-Key` moves the money once. The second answer is the
first one, repeated:

```
POST /v1/accounts/9e72f5ce-6807-4a3c-876c-2972c998cbbd/transfers
Idempotency-Key: transfer-0001

HTTP/1.1 201 Created
Idempotency-Replayed: true

{"transactionId":"f375b547-b155-45ef-b41f-b72fcc9e7904","type":"transfer",
 "accountId":"9e72f5ce-6807-4a3c-876c-2972c998cbbd","amountInCents":2500,"balanceAfterInCents":7500,
 "counterpartyAccountId":"8e2223cf-71e7-4dc0-b00d-1e934b25a3ac","createdAt":"2026-12-28T21:40:33.730Z"}
```

## Run it

You need Git, Docker with Compose, and Node.js 24.11 or later.

```bash
git clone https://github.com/marcostulioo/bank-clean-code-nestjs.git
cd bank-clean-code-nestjs
npm run setup
```

`npm run setup` creates `.env` with a random JWT secret and database password. It never changes a
`.env` that already exists.

### Option 1: everything in Docker

```bash
docker compose up --detach --build --wait
scripts/smoke.sh
```

This starts PostgreSQL, applies the migrations and serves the API on <http://localhost:3000>. The smoke
test registers a user, moves money between two accounts and checks the balances. Compose runs the API
in production mode, so `/docs` is off here, unless `.env` has `OPENAPI_ENABLED=true`.

### Option 2: only the database in Docker

For development, with reload on save and Swagger UI on <http://localhost:3000/docs>:

```bash
npm ci
docker compose up --detach --wait db
npm run db:deploy
npm run start:dev
```

Recent versions of npm end `npm ci` with `allow-scripts` warnings. They are harmless here.

To stop, press Ctrl-C in the development server of option 2, then run `docker compose down` for the
containers of either option. Add `--volumes` to delete the data too.

### When something does not start

- **Port 5432 is taken:** change `DB_PORT` in `.env`, and the port inside `DATABASE_URL` with it.
- **Port 3000 is taken:** change `API_PORT` for option 1, or `PORT` for option 2. The smoke test then needs
  the address: `scripts/smoke.sh http://127.0.0.1:<port>`.
- **"Authentication failed" after changing `POSTGRES_PASSWORD`:** PostgreSQL applies the password only
  when its volume is first created. `docker compose down --volumes` starts again, without the data.

### Environment variables

The API reads them once at startup and refuses to start when one is invalid.
[`.env.example`](.env.example) explains each in detail. Both options read them from `.env`, except that
option 1 sets `DATABASE_URL`, `NODE_ENV` and `PORT` itself, in [`compose.yaml`](compose.yaml).

<details>
<summary>All variables and their defaults</summary>

| Variable                                   | Default                        | Purpose                                                |
| ------------------------------------------ | ------------------------------ | ------------------------------------------------------ |
| `DATABASE_URL`                             | required                       | PostgreSQL 17 or later                                 |
| `JWT_SECRET`                               | required                       | At least 32 characters; known placeholders are refused |
| `JWT_ISSUER`, `JWT_AUDIENCE`               | `bank-api`, `bank-api-clients` | Checked in every access token                          |
| `JWT_ACCESS_TTL_SECONDS`                   | `900`                          | Lifetime of an access token, at most 1 day             |
| `REFRESH_TTL_SECONDS`                      | `604800`                       | Lifetime of a refresh token, at most 1 year            |
| `RATE_LIMIT_MAX`, `RATE_LIMIT_TTL_SECONDS` | `100`, `60`                    | Requests per IP in each window                         |
| `AUTH_RATE_LIMIT_MAX`                      | `5`                            | The same, for login and for register                   |
| `CORS_ORIGINS`                             | none                           | Exact origins, separated by commas                     |
| `TRUST_PROXY`                              | none                           | Address or subnet of your reverse proxy                |
| `OPENAPI_ENABLED`                          | on, except in production       | Serves `/docs` and `/docs-json`                        |
| `NODE_ENV`, `PORT`, `LOG_LEVEL`            | `development`, `3000`, `info`  |                                                        |
| `POSTGRES_PASSWORD`, `DB_PORT`, `API_PORT` | set by setup, `5432`, `3000`   | Read only by Compose                                   |

</details>

## Architecture

One folder per feature (`auth`, `accounts`, `transactions`), with the same four layers inside. Arrows
are imports:

```mermaid
flowchart LR
    subgraph module["src/modules/transactions"]
        http["http<br/>controllers, Zod schemas"] --> application["application<br/>use cases, ports"]
        infra["infra<br/>Prisma adapters"] --> application
        application --> domain["domain<br/>entities, rules, errors"]
        infra --> domain
        http --> domain
    end
    application --> contract["accounts/contract.ts<br/>framework-free"]
    http --> index["accounts/index.ts, auth/index.ts<br/>HTTP helpers"]
```

- `domain` and `application` import no framework, no database client and no npm package.
- `http` and `infra` never import each other. The module file connects them.
- In a module, only `infra` reaches the database.
- A module is reached only through its `index.ts` or `contract.ts`.

[dependency-cruiser](.dependency-cruiser.cjs) fails the build when one of these is broken, and
[a test](test/arch/boundaries.test.ts) proves that each rule fires on code that breaks it.

### What happens in a transfer

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant P as PostgreSQL
    C->>A: POST /v1/accounts/{id}/transfers + Idempotency-Key
    A->>A: check token, header and body
    A->>P: BEGIN, then insert the key
    alt key already used for the same request
        P-->>A: stored response
        A-->>C: 201 + Idempotency-Replayed: true
    else new key
        A->>P: read the source: is the caller the owner?
        A->>P: SELECT both accounts FOR UPDATE, in id order
        A->>A: apply the rules in the Account entity
        A->>P: save balances, transaction, two ledger entries, response
        A->>P: COMMIT
        A-->>C: 201
    end
```

Everything between `BEGIN` and `COMMIT` is kept or lost together, the key included. A duplicate that
arrives in the meantime waits at the insert, then receives the first response.

## Stack

| Choice                    | Why                                                                |
| ------------------------- | ------------------------------------------------------------------ |
| NestJS 12 on `node:http`  | Dependency injection and modules, without Express or Fastify       |
| TypeScript 6, strict, ESM | The compiler is the first reviewer of generated code               |
| PostgreSQL 18             | Row locks and constraints do the work that application code cannot |
| Prisma 7                  | Typed queries and migrations; raw SQL where a row lock is needed   |
| Zod 4                     | One schema validates the request and documents it in OpenAPI       |
| Vitest, Testcontainers    | End-to-end tests run against a real PostgreSQL                     |
| Stryker                   | Changes the code on purpose to see whether a test notices          |

## Tests

| Command                 | What it runs                                                   | Docker |
| ----------------------- | -------------------------------------------------------------- | ------ |
| `npm run verify:fast`   | Format, lint, types, boundaries, architecture and unit tests   | No     |
| `npm run verify`        | All of the above, end-to-end tests and build                   | Yes    |
| `npm run test:mutation` | Mutation testing of `domain` and `application`; fails below 80 | No     |

Run `npm ci` first. The end-to-end tests start their own database and never touch yours.

[The CI workflow](.github/workflows/ci.yml) runs `verify`, a secret scan, `npm audit`, an image scan, the
smoke test and, on pull requests, mutation testing. It has not run on GitHub yet.

## What version 1 got wrong

Version 1 is kept in the git tag `v1`. Its 73 tests passed with 100% coverage. With both of its balance
checks removed, all 73 still pass. Only the coverage threshold complains (99.25%), because the lines that
raise the error can no longer be reached. These defects were measured by calling version 1, and each
one is now a test:

| In version 1                                                                 | Now covered by                                                                                              |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| A transfer of a negative amount took 1000 from the receiver and answered 200 | [`answers 400 for an amount of %s on every route`](test/e2e/transactions.test.ts)                           |
| A withdrawal of a negative amount created money                              | The same test, and [`refuses an amount of %s`](test/unit/modules/transactions/deposit-and-withdraw.test.ts) |
| 20 deposits of 10 at the same time left between 10 and 30, not 200           | [`keeps every one of 20 concurrent deposits`](test/e2e/transactions.concurrency.test.ts)                    |
| 10 withdrawals of the full balance at the same time all succeeded            | [`pays the full balance out once to 10 concurrent withdrawals`](test/e2e/transactions.concurrency.test.ts)  |
| A failure in the middle of a transfer lost the amount                        | [`changes nothing when %s, and can be retried with its key`](test/e2e/transactions.test.ts)                 |

## Security

| Covered         | How                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------ |
| Access          | Every route needs a token unless marked `@Public()`; [a test](test/e2e/auth.test.ts) calls all of them without one |
| Ownership       | Someone else's account answers the same 404 as one that does not exist                                             |
| Passwords       | Argon2id, 12 to 128 characters; login does the same work for an unknown email                                      |
| Sessions        | Refresh tokens are stored as hashes and change on every use; using an old one ends the session                     |
| Input           | Unknown fields are refused, bodies are limited to 100 kB, amounts are whole cents within limits                    |
| Money           | Constraints in the database refuse a negative balance, and a trigger refuses changes to the ledger                 |
| Errors and logs | One format (RFC 9457) without internal details; logs keep an allow-list of request fields                          |

### Known limits

Read these before using it for something real.

**Access and abuse**

- Rate limits are counted in memory, per IP. With more than one instance they need a shared store.
- Login has no limit per account, because it would let anyone lock someone else out. Guessing spread
  over many IPs needs a second factor or a risk check.
- After a logout, an access token stays valid until it expires, 15 minutes by default.
- A session has no maximum age: it lives as long as it is refreshed in time.
- `TRUST_PROXY` refuses `/0`, but a list that adds up to every address, such as
  `0.0.0.0/1,128.0.0.0/1`, still lets each client choose the IP it is counted under.
- Requests refused before routing, such as malformed JSON, are not rate limited. Limiting the volume of
  traffic belongs to the proxy in front.
- Two answers reveal something on purpose: register says that an email is taken, and a transfer says
  that the destination account is closed or full. The statement cursor also reveals the global number
  of entries.

**The bank example**

- `POST /v1/accounts/{id}/deposits` lets users credit their own account from nothing, because the example
  has no payment provider.

**Data growth**

- Expired refresh tokens and idempotency keys are never deleted. Add a cleanup job.
- A user can open any number of accounts, and the account list has no pagination.

**Database**

- PostgreSQL 16 and earlier cannot run the migrations: the email constraint uses a collation added in 17.
- PgBouncer refuses the connection by default, because the API sends `statement_timeout` and
  `idle_in_transaction_session_timeout` when it connects.
- A money route that waits too long for a connection or a lock answers 503 and can be retried. A plain
  read is not blocked by a row lock, but it answers 500 when it gets no connection within 10 s, or when
  its statement is stuck for 9 s, for example behind a table lock.

## Working with an AI agent

[`AGENTS.md`](AGENTS.md) holds the commands, the map of the code and the rules that no tool can check.
Claude Code loads it through [`CLAUDE.md`](CLAUDE.md). There is a recipe for each common task:

| Task                             | Recipe                                                               |
| -------------------------------- | -------------------------------------------------------------------- |
| Add an operation to a module     | [`new-use-case`](.claude/skills/new-use-case/SKILL.md)               |
| Add a module with its own table  | [`new-module`](.claude/skills/new-module/SKILL.md)                   |
| Start a project without the bank | [`remove-bank-example`](.claude/skills/remove-bank-example/SKILL.md) |

In Claude Code, each recipe is a command, such as `/new-use-case`. With another agent, or by hand, open
the file and follow the steps. The work is done when `npm run verify` passes.

## Using it as a template

Clone the repository and follow `remove-bank-example` before you add anything. It deletes the accounts
and transactions, keeps authentication and the shared code, and renames the project.

## Decisions

| Decision                                                    | Alternative                       | Why                                                                   |
| ----------------------------------------------------------- | --------------------------------- | --------------------------------------------------------------------- |
| Folders by feature                                          | Folders by layer, as in version 1 | A change stays in one folder, and the example can be deleted          |
| Lock the account rows                                       | A version column and retries      | Under contention requests wait instead of failing                     |
| Idempotency keys in PostgreSQL                              | Redis                             | The key and the money commit together, or not at all                  |
| Interfaces only for the database, hashing, tokens and clock | One for every use case            | Fewer files that say nothing                                          |
| Mutation score as the target                                | Coverage                          | Coverage shows that a line ran, not that a test would notice it break |

The full reasoning is in [the design document](docs/superpowers/specs/2026-12-28-boilerplate-v2-design.md).

**Next:** a shared store for the rate limit, a cleanup job for old tokens and keys, pagination of the
account list, and metrics.

## License

[MIT](LICENSE)
