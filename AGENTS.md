# AGENTS.md

NestJS 12, Prisma 7 and PostgreSQL 18 API with one folder per feature. Tools enforce the
boundaries; this file lists what they cannot see. Use a recipe for your task before editing.

## Recipes (`.claude/skills/`)

- Add a use case to a module: `.claude/skills/new-use-case/SKILL.md`
- Add a module: `.claude/skills/new-module/SKILL.md`
- Delete the bank example (accounts, transactions): `.claude/skills/remove-bank-example/SKILL.md`

## Commands

- `npm run setup`: create `.env` with random secrets. Run once.
- `docker compose up --detach db`: Postgres for `npm run start:dev` and `npm run db:migrate`.
- `npm run verify:fast`: format, lint, types, boundaries, arch tests, unit tests. Run while working.
- `npm run verify`: `verify:fast`, e2e tests (need Docker) and build. Exit code 0 before you finish.
- `npm run format` fixes formatting. `npm run test:mutation` runs Stryker over domain and
  application with the unit tests only and fails under a score of 80.
- `npm run db:migrate` is `prisma migrate dev`. `npm run db:generate` rebuilds the Prisma client;
  run it after every schema or migration change, because Prisma 7 does not.

## Map

- `src/main.ts`, `src/app.module.ts` (lists every module), `src/app.setup.ts` (HTTP stack).
- `src/modules/<name>/domain`: entities, value objects, domain errors. Imports nothing outside.
- `src/modules/<name>/application`: use cases; its `ports` folder holds abstract classes (DI tokens).
- `src/modules/<name>/infra`: Prisma, argon2 and JWT adapters. `http`: controller and Zod schemas.
- `src/modules/<name>/<name>.module.ts` wires the use cases. Other modules import only
  `src/modules/<name>/index.ts` (Nest module, HTTP helpers) or `src/modules/<name>/contract.ts`.
- `src/shared/{domain,application,config,database,http,logging,health,nest}`: code for all modules.
- `prisma/schema.prisma` and `prisma/migrations`; `scripts/smoke.sh` walks the running API.
- `test/unit` (in-memory fakes from `test/support/in-memory`), `test/e2e` (real Postgres through
  `test/support/create-test-app.ts`), `test/arch` (boundary rules and this file's paths).

## Already enforced: do not work around

- `npm run arch` and `test/arch`: layer and module boundaries, no cycles, module layout.
- `npm run lint`: no `any`, no inline `eslint-disable`, `process.env` only in `src/shared/config`.
- `test/e2e/auth.test.ts`: every route is private unless it has `@Public()`; a new public route
  must be added to its `PUBLIC_ROUTES` on purpose.
- `npm run format:check`, `npm run typecheck` and `provideUseCase` (checks constructor tokens).

## Rules the tools cannot see

- A use case is a plain class with no decorator and one public method, `execute`. Register it in
  the module file with `provideUseCase(UseCase, [Token, ...])`.
- A port exists only at a real boundary: database, hashing, tokens, clock. No interface for a use case.
- Throw a `DomainError` subclass with a stable `code` and a `kind`. Only
  `src/shared/http/problem-details.filter.ts` maps a kind to a status.
- Another user's resource answers 404, never 403, so ids stay unconfirmed.
- A setting is read in `src/shared/config/env.schema.ts` and listed in `.env.example`.
- Comments say why. Code, comments and commits are in English.
- Inside `UnitOfWork.run`: a database error or a failed nested `run` rejects the whole unit even
  when you catch it; never run queries at the same time (no `Promise.all` of queries); `await`
  every nested `run`.
- Never throw inside a unit whose writes must survive. Return a result, let the unit commit, then
  throw: `src/modules/auth/application/refresh-session.use-case.ts`.
- Passwords, tokens, hashes and secrets never go into errors, logs or validation messages. Log
  masking is a safety net, not a licence.
- Constraints Prisma cannot express (CHECK, triggers) go by hand into the migration SQL. A
  committed migration is never edited; add a new one.
- Tests that assert an error use `rejects.toMatchObject` or `toThrow`, never `try`/`catch`.

## Bank example rules (the remove-bank-example recipe deletes this section)

- Balances change only on accounts returned by `lockByIds`, inside `UnitOfWork.run`. Lock every
  account of one operation in a single call: it locks in ascending id order.
- Check ownership with `requireOwnedAccount` on an unlocked read before locking, and again on the
  locked row.
- Amounts go through `Money.operationAmount`.
- A route that moves money runs its work in `Idempotency.run` and requires `Idempotency-Key`.

## Never

- Weaken a lint rule, arch rule, test, threshold (80 mutation score) or CI check to get green.
  Fix the code. Do not delete or skip a failing test.
