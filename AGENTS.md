# AGENTS.md

NestJS 12, Prisma 7, PostgreSQL 18, one folder per feature. Tools enforce the boundaries; this file
lists what they cannot see. Use a recipe for your task before editing.

## Recipes (`.claude/skills/`)

- Add a use case to a module: `.claude/skills/new-use-case/SKILL.md`
- Add a module: `.claude/skills/new-module/SKILL.md`
- Start a new project by deleting the bank example: `.claude/skills/remove-bank-example/SKILL.md`

## Commands

- `npm ci` installs. `npm run setup` creates `.env` once. `docker compose up --detach --wait db`
  starts Postgres for `npm run start:dev`.
- `npm run verify:fast`: format, lint, types, boundaries, arch tests, unit tests. Run while working.
- `npm run verify`: `verify:fast`, e2e tests (need Docker) and build. Exit code 0 before you finish.
- `npm run format` fixes formatting. `npm run test:mutation`: Stryker over domain and application,
  unit tests only, threshold in `stryker.config.json`.
- `npm run --silent db:diff` prints the SQL from the database to `prisma/schema.prisma`;
  `npm run db:deploy` applies migrations; `npm run db:generate` rebuilds the client after each
  schema or migration change. `npm run db:migrate` needs a terminal: do not use it.

## Map

- `src/app.module.ts` lists every module; `src/app.setup.ts` is the HTTP stack.
- `src/modules/<name>/domain`: entities and errors; imports only its own `domain` and `src/shared/domain`.
- `src/modules/<name>/application`: use cases; its `ports` folder holds abstract classes (DI tokens).
- `src/modules/<name>/infra`: Prisma, argon2, JWT adapters. `http`: controller and Zod schemas.
- `src/modules/<name>/<name>.module.ts` wires the use cases. Other modules import only
  `src/modules/<name>/index.ts` (Nest module, HTTP helpers) or `src/modules/<name>/contract.ts`.
- `src/shared/{domain,application,config,database,http,logging,health,nest}`: code for all modules.
  `scripts/smoke.sh` walks the running API.
- `test/unit` (in-memory fakes from `test/support/in-memory`), `test/e2e` (real Postgres through
  `test/support/create-test-app.ts`), `test/arch` (boundary rules and this file's paths).

## Already enforced: do not work around

- `npm run arch` and `test/arch`: layer and module boundaries, no cycles, module layout.
- `npm run lint`: no `any`, no `eslint-disable`, `process.env` only in `src/shared/config`, no
  `new Date()` or `Date.now()` in `domain` and `application` (the time comes from `Clock`).
- `test/e2e/auth.test.ts`: a route without `@Public()` must answer 401 without a token.

## Rules the tools cannot see

- A use case is a plain class with no decorator and one public method, `execute`. Register it in
  the module file with `provideUseCase(UseCase, [Token, ...])`.
- A port exists only at a real boundary: database, hashing, tokens, clock. No interface for a use case.
- Only a module's own `infra` queries its tables. Other modules go through its public contract.
- Throw a `DomainError` subclass with a stable `code` and a `kind`. `KIND_STATUS` in
  `src/shared/http/problem-details.ts` maps a kind to a status.
- Another user's resource answers 404, never 403: ids stay unconfirmed.
- A setting is read in `src/shared/config/env.schema.ts` and listed in `.env.example`.
- Do not catch a database error inside `UnitOfWork.run` and carry on: the unit still rejects. Do
  not run queries at the same time inside one unit (no `Promise.all` of queries).
- Catch only the error types you mean to translate and rethrow the rest: a bare `catch` hides bugs.
- Never throw inside a unit whose writes must survive: return a result, let it commit, then throw
  (`src/modules/auth/application/refresh-session.use-case.ts`). A check on locked rows runs after
  the lock.
- No HTTP call, email or other slow side effect inside a unit: it is cut after 10 s and rolled
  back. Do it after the unit commits.
- Passwords and refresh tokens are stored only as hashes. Reusing a spent refresh token revokes its
  family. Login does the same work and gives the same answer for an unknown email and a wrong
  password. Login and register keep `@AuthRateLimit()`.
- Secrets, tokens, hashes and passwords never go into errors, logs or validation messages. Log
  masking is a safety net, not a licence.
- A CHECK or trigger goes by hand into the migration SQL. A committed migration is never edited.
- Tests that assert an error use `rejects.toMatchObject` or `toThrow`, never `try`/`catch`.
- Never weaken a lint rule, arch rule, test, threshold or CI check to get green; fix the code.

## Bank example rules (the remove-bank-example recipe deletes this section)

- Balances change only on accounts returned by `lockByIds`, inside `UnitOfWork.run`. Lock every
  account of one operation in a single call: it locks in ascending id order.
- Check ownership with `requireOwnedAccount` before locking and again on the locked row.
- Money is `bigint` cents and becomes a number only at the HTTP edge. Amounts go through
  `Money.operationAmount`.
- A balance change writes its transaction and ledger entries in the same unit. Both tables are
  append-only: a later state such as "refunded" is a new linked row, never an update.
- A route that moves money runs its work in `Idempotency.run` and requires `Idempotency-Key`.
