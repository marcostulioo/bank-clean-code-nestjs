# Boilerplate v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the v1 code with a NestJS 12 starter whose architecture, security base and bank example are verified by one command.

**Architecture:** Feature modules (`auth`, `accounts`, `transactions`) with `domain`, `application`, `infra` and `http` inside each, over a `shared` platform. Use cases are framework-free classes that receive abstract-class ports; a unit of work built on `AsyncLocalStorage` lets repositories join one database transaction.

**Tech Stack:** Node 24.11+ / 26, NestJS 12.7 on `@nestjs/platform-node`, TypeScript 6.0, Prisma 7.10, PostgreSQL 18, Zod 4, Vitest 5, Testcontainers, Stryker, dependency-cruiser.

**Spec:** `docs/superpowers/specs/2026-12-28-boilerplate-v2-design.md`

## Global Constraints

- `engines.node` is `>=24.11`; Docker and CI use Node 26. ESM (`"type": "module"`), relative imports end in `.js`.
- TypeScript `~6.0`; Prisma, `@prisma/client`, `@prisma/adapter-pg` `^7.10`; never TypeScript 7 or Prisma 8. No Express, Fastify, `class-validator` or `class-transformer`.
- tsconfig: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `experimentalDecorators`, `emitDecoratorMetadata`, `module: nodenext`.
- `domain` imports only its own `domain` and `shared/domain`. `application` imports only `domain`, `application`, their `shared` counterparts and another module's `contract.ts`. `http` and `infra` never import each other. Modules import each other only through `index.ts` (Nest module, HTTP helpers) or `contract.ts` (framework-free re-exports of own `domain` and `application`). `shared` never imports `modules`. No cycles. `process.env` only in `src/shared/config`.
- Ports are abstract classes used as DI tokens. Use cases have no interface and no decorators, expose one public method `execute`, and are wired with `provideUseCase`.
- Every route is private unless marked `@Public()`.
- Errors leave the API only as RFC 9457 `application/problem+json`.
- No `any`, no `eslint-disable`, no `@ts-ignore`. An error assertion uses `rejects.toMatchObject` / `toThrow`, never `try/catch`.
- Code, comments, commits and committed docs in English. Comments explain why, not what.
- Conventional Commits, imperative, about 72 characters, no trailing period. No AI co-author or "generated with" line. Never change git `user.name` or `user.email`. Never push.
- Never commit anything under `docs/estudos/`.
- E2E tests use Testcontainers with `postgres:18-alpine` and never read `DATABASE_URL` from the developer's environment.

## Review Focus

1. Refresh token used twice at the same moment: exactly one caller gets new tokens, the other gets 401 and the family is revoked (Task 4).
2. Two opposite transfers (A to B, B to A) at the same time: both finish, no deadlock error (Task 6).
3. Same `Idempotency-Key` sent concurrently: one movement, both callers get the same body (Task 6).
4. Malformed ids, unparsable JSON and oversized bodies: 400, 400 and 413 as problem+json, never 500 (Tasks 2 and 5).
5. A money value sent as `10.5`, `"100"`, `0`, `-1` or `1e21`: 400 and no movement (Task 6).

---

### Task 1: Project skeleton and enforced boundaries

**Files:**
- Delete: all v1 code and config (`src`, `test`, `.eslintrc.js`, `.prettierrc`, `Dockerfile`, `docker-compose.yaml`, `jest-e2e.json`, `package-lock.json`, `tsconfig*.json`, `nest-cli.json`, `.env.example`). Keep `README.md` until Task 9.
- Create: `package.json`, `package-lock.json`, `.nvmrc` (`26`), `tsconfig.json`, `tsconfig.build.json`, `nest-cli.json`, `eslint.config.js`, `.prettierrc.json`, `.prettierignore`, `.editorconfig`, `.dependency-cruiser.cjs`, `vitest.config.ts`
- Create: `src/main.ts`, `src/app.module.ts`, `src/app.setup.ts`, `src/shared/health/{health.module,health.controller}.ts`
- Test: `test/arch/boundaries.test.ts`, `test/arch/fixtures/**`, `test/e2e/health.test.ts`

**Interfaces:**
- Produces: `createHttpAdapter(): NodeAdapter` and `configureApp(app: NestNodeApplication): void` in `src/app.setup.ts`, both used by `main.ts` and by tests so they run the same app.
- Produces scripts: `format`, `format:check`, `lint` (`--max-warnings 0`), `typecheck` (covers `src` and `test`), `arch`, `test:unit`, `test:arch`, `test:e2e`, `build`, `start`, `start:dev`, `verify:fast` (format:check, lint, typecheck, arch, test:arch, test:unit) and `verify` (`verify:fast`, test:e2e, build).
- Produces Vitest projects named `unit` (`test/unit`), `arch` (`test/arch`), `e2e` (`test/e2e`), transformed with `unplugin-swc` so decorator metadata works.

- [ ] **Step 1: Remove v1 files and install the dependency set**

Runtime: `@nestjs/{common,core,platform-node,swagger,jwt,terminus}@^12`, `@nestjs/throttler@^6.8`, `nestjs-pino`, `pino`, `pino-http`, `helmet`, `argon2`, `zod@^4.6`, `reflect-metadata`, `rxjs@^7.8`, `@prisma/client@^7.10`, `@prisma/adapter-pg@^7.10`, `pg`. Dev: `typescript@~6.0`, `@nestjs/{cli,testing}@^12`, `prisma@^7.10`, `vitest@^5`, `@vitest/coverage-v8`, `unplugin-swc`, `@swc/core`, `testcontainers`, `@testcontainers/postgresql`, `supertest`, `eslint@^10`, `@eslint/js`, `typescript-eslint@^8.77`, `prettier`, `dependency-cruiser`, `@stryker-mutator/{core,vitest-runner}`, `pino-pretty`, types. Package name `bank-clean-code-nestjs`, version `2.0.0`, `private: true`.
Add npm `overrides` lifting `effect` and `mysql2` (pulled in by the Prisma CLI) to patched versions. `npm audit --audit-level=high` must exit 0.

- [ ] **Step 2: Write the boundary test first**

`test/arch/boundaries.test.ts` runs dependency-cruiser with the project's own rules against small violating fixtures and asserts the rule name reported. One case per rule: `domain-is-pure`, `domain-no-npm`, `application-is-framework-free`, `http-not-infra`, `infra-not-http`, `modules-only-through-public-files`, `contract-is-framework-free`, `shared-domain-is-pure`, `shared-application-is-framework-free`, `shared-not-modules`, `no-circular`. One more case runs it over the real `src` and expects zero violations. Fixtures mirror `src/modules/<name>/...` below `test/arch/fixtures` and are excluded from lint, typecheck and the normal `arch` run.

- [ ] **Step 3: Run it, see it fail, then write `.dependency-cruiser.cjs`**

Run: `npm run test:arch`. Expected: FAIL before the config exists, PASS after. `npm run arch` exits 0.

- [ ] **Step 4: Configure ESLint**

`typescript-eslint` `strictTypeChecked`, `no-explicit-any` as error, and `process.env` banned through `no-restricted-properties` everywhere except `src/shared/config/**` and `test/support/**`. Prove the ban with a case in `test/arch` that lints a snippet through the ESLint API and expects the message.

- [ ] **Step 5: Write the failing health test, then the app**

```ts
const res = await request(app.getHttpServer()).get('/health/live');
expect(res.status).toBe(200);
expect(res.body).toEqual({ status: 'ok' });
```

`main.ts` creates `NestFactory.create<NestNodeApplication>(AppModule, createHttpAdapter(), { bufferLogs: true })`, calls `configureApp`, enables shutdown hooks and listens on port 3000 (Task 2 makes it configurable).

- [ ] **Step 6: Run `npm run verify`, expect exit 0, and commit**

`feat!: replace v1 with a NestJS 12 skeleton on node:http`

---

### Task 2: Shared platform (config, errors, logging, HTTP protection, OpenAPI)

**Files:**
- Create: `src/shared/config/{env.schema,app-config,config.module}.ts`, `.env.example`, `scripts/setup.mjs`
- Create: `src/shared/domain/domain-error.ts`, `src/shared/http/{problem-details.filter,problem-details,request-id,public.decorator,zod-types}.ts`, `src/shared/logging/logging.module.ts`, `src/shared/http/{rate-limit.module,openapi}.ts`
- Create: `src/shared/nest/provide-use-case.ts` (not in `shared/application`, which is framework-free)
- Modify: `src/app.setup.ts`, `src/app.module.ts`, `src/main.ts`
- Test: `test/unit/shared/config/env.schema.test.ts`, `test/unit/shared/http/problem-details.test.ts`, `test/e2e/platform.test.ts`, `test/support/{create-test-app,test-config}.ts`

**Interfaces:**
- Produces: `parseEnv(env: Record<string, string | undefined>): AppConfig` that throws one readable error listing every invalid variable; `AppConfig` is an injectable class with readonly fields `nodeEnv, port, databaseUrl, jwt{secret,issuer,audience,accessTtlSeconds}, refreshTtlSeconds, corsOrigins, trustProxy, rateLimit{limit,ttlSeconds,authLimit}, logLevel, openApiEnabled`.
- Produces: `abstract class DomainError extends Error { abstract readonly code: string; abstract readonly kind: ErrorKind }` with `type ErrorKind = 'validation' | 'unauthenticated' | 'forbidden' | 'not_found' | 'conflict' | 'rule_violation'`.
- Produces: `provideUseCase<T, A extends unknown[]>(useCase: new (...args: A) => T, deps: InjectionTokens<A>): Provider`, where the dependency tuple is type-checked against the constructor.
- Produces: `@Public()` with metadata key `IS_PUBLIC`; `createTestApp(overrides?: Partial<AppConfig>): Promise<{ app: NestNodeApplication; close(): Promise<void> }>`.

- [ ] **Step 1: Config, test first**

Cases: a valid env parses with defaults (`PORT` 3000, `JWT_ACCESS_TTL_SECONDS` 900, `REFRESH_TTL_SECONDS` 604800, `RATE_LIMIT_MAX` 100, `RATE_LIMIT_TTL_SECONDS` 60, `AUTH_RATE_LIMIT_MAX` 5, `OPENAPI_ENABLED` true outside production and false in production, `CORS_ORIGINS` empty); `JWT_SECRET` missing, shorter than 32, or containing `change-me`, `changeme`, `secret-here`, `your-secret` or made of one repeated character is refused in every `NODE_ENV`; `CORS_ORIGINS=*` is refused; two invalid variables are both named in the error and no value is printed.
`.env.example` leaves `JWT_SECRET=` empty with a comment. `npm run setup` (`scripts/setup.mjs`) creates `.env` from it with a random secret and never overwrites an existing `.env`. `main.ts` loads `.env` with `process.loadEnvFile` when the file exists.

- [ ] **Step 2: Error contract, test first**

The filter maps `ErrorKind` as in the spec table. Bodies are `{ type: 'about:blank', title, status, code, detail, requestId, errors? }`. Validation errors use code `VALIDATION_FAILED` and `errors: [{ path, message }]`. Nest `HttpException`s are mapped to the same shape. An unknown error gives 500, code `INTERNAL_ERROR`, detail `Unexpected error`, and its message appears in the log and not in the response.

- [ ] **Step 3: HTTP protection, e2e first**

`test/e2e/platform.test.ts` mounts a small probe controller and asserts:
- security headers present (`content-security-policy`, `x-content-type-options: nosniff`)
- no `access-control-allow-origin` for an unlisted origin, present for a listed one
- body over 100 kB gives 413, malformed JSON gives 400, unknown body field gives 400, unknown route gives 404, all `application/problem+json`
- `X-Request-Id` is generated as a UUID, a valid incoming one (`^[A-Za-z0-9_-]{8,64}$`) is kept, an invalid one is replaced
- request 101 in a minute gives 429 with `Retry-After`; `/health/live` never does
- `X-Forwarded-For` does not change the rate-limit key when `TRUST_PROXY` is unset
- `/docs-json` lists a probe route with its Zod schema; it is 404 when `openApiEnabled` is false
- the log line for a request with `authorization` and a `password` field contains neither value

URI versioning with default version `1`; `/health` and `/docs` stay outside it.

- [ ] **Step 4: Run `npm run verify` and commit**

`feat: add config, error contract, logging and http protection`

---

### Task 3: Database, unit of work and readiness

**Files:**
- Create: `prisma/schema.prisma` (generator `prisma-client`, output `../src/generated/prisma`, ignored by git, lint and format), `prisma.config.ts`, `src/shared/database/{prisma.service,database.module,prisma-unit-of-work}.ts`, `src/shared/application/unit-of-work.ts`
- Modify: `src/shared/health/*`, `package.json` (`db:generate`, `db:migrate`, `db:deploy`; `typecheck`, `build` and the tests must work on a fresh clone after `npm ci`)
- Test: `test/support/postgres.ts`, `test/e2e/unit-of-work.test.ts`, `test/e2e/health.test.ts`

**Interfaces:**
- Produces: `abstract class UnitOfWork { abstract run<T>(work: () => Promise<T>): Promise<T> }`. Nested `run` joins the outer transaction.
- Produces: `PrismaService` with `get client()`, returning the transaction client inside `run` and the root client outside. Repositories always use `client`.
- Produces: one Postgres container per e2e run (Vitest global setup) with migrations applied to a template database, and one cloned database per test file, so files run in parallel. `createTestApp` receives that database URL.

- [ ] **Step 1: Write the failing tests**

`unit-of-work.test.ts`, on a table created by the test itself: commit persists; a throw rolls back everything; a throw from a nested `run` rolls back the outer work; two concurrent `run`s do not see each other's client.
`health.test.ts`: `/health/ready` is 200 with the database up and 503 problem+json after the container connection is broken, while `/health/live` stays 200.

- [ ] **Step 2: Implement with `AsyncLocalStorage` and an interactive `$transaction`** (isolation `ReadCommitted`, `maxWait` 5 s, `timeout` 10 s). Disconnect on shutdown.

- [ ] **Step 3: Run `npm run verify` twice in a row, expect exit 0 both times, and commit**

`feat: add prisma, unit of work and readiness check`

---

### Task 4: Auth module

**Files:**
- Create: `prisma/migrations/*_auth/migration.sql`, models `User`, `RefreshToken`
- Create under `src/modules/auth/`: `domain/{user,email,password-policy,refresh-token,errors}.ts`; `application/{register,login,refresh-session,logout,get-current-user}.use-case.ts`; `application/ports/{user.repository,refresh-token.repository,password-hasher,access-token.service,refresh-token.generator}.ts`; `infra/{prisma-user.repository,prisma-refresh-token.repository,argon2-password-hasher,jwt-access-token.service,crypto-refresh-token.generator}.ts`; `http/{auth.controller,auth.schemas,auth.guard,current-user.decorator}.ts`; `auth.module.ts`; `index.ts`
- Create: `src/shared/application/clock.ts` (`abstract class Clock { abstract now(): Date }`) and its system implementation in `src/shared/nest`
- Test: `test/unit/modules/auth/*.test.ts`, `test/e2e/auth.test.ts`, `test/support/{auth,in-memory/*}.ts`

**Interfaces:**
- Produces from `index.ts`: `AuthModule`, `CurrentUser` (parameter decorator), `type AuthenticatedUser = { id: string }`. The guard is registered globally by `AuthModule`.
- Produces for tests: `signUp(app): Promise<{ accessToken: string; refreshToken: string; userId: string }>`.
- Session responses are `{ accessToken, refreshToken, expiresInSeconds, tokenType: 'Bearer' }`.

- [ ] **Step 1: Domain and use cases, unit tests first with in-memory ports and a fixed clock**

- email is trimmed and lowercased; an invalid one is refused
- password of 11 or 129 characters is refused, 12 and 128 accepted
- registering an existing email gives `EMAIL_ALREADY_REGISTERED` (conflict)
- login with unknown email and with wrong password give the same `INVALID_CREDENTIALS` error, and the hasher's `verify` is called in both cases
- refresh rotates: the old token stops working, the new one works
- reusing a spent token gives `INVALID_REFRESH_TOKEN` and revokes the family, including the newest token
- expired and revoked tokens give `INVALID_REFRESH_TOKEN`
- logout revokes the family and succeeds for an unknown token

- [ ] **Step 2: Persistence**

`users.email` unique; the repository turns Prisma `P2002` into `EMAIL_ALREADY_REGISTERED`. `refresh_tokens` stores `token_hash` (SHA-256, unique), `family_id`, `expires_at`, `used_at`, `revoked_at`. Spending a token is one conditional update (`used_at IS NULL AND revoked_at IS NULL`) whose row count decides the winner. Family revocation runs in its own committed step: throwing inside the same `UnitOfWork.run` would roll it back.

- [ ] **Step 3: HTTP, e2e first**

Status codes: register 201, login 200, refresh 200, logout 204, me 200. Also assert:
- every registered route except `/health/*`, `/docs*` and the ones marked `@Public()` answers 401 without a token; the test enumerates routes from the OpenAPI document, so a new unprotected route fails it
- tokens that are expired, signed with another secret, `alg: none`, or with a wrong `iss` or `aud` give 401
- responses never contain `passwordHash`
- the sixth login in a minute from one IP gives 429
- two concurrent refreshes with one token: one 200, one 401, and afterwards the family is dead
- four concurrent registrations of one email: one 201, three 409

- [ ] **Step 4: Run `npm run verify` and commit**

`feat(auth): add registration, login and rotating refresh tokens`

---

### Task 5: Accounts module

**Files:**
- Create: `prisma/migrations/*_accounts/migration.sql`, model `Account`
- Create under `src/modules/accounts/`: `domain/{account,errors}.ts`; `application/{open-account,list-accounts,get-account,close-account}.use-case.ts`; `application/ports/account.repository.ts`; `infra/prisma-account.repository.ts`; `http/{accounts.controller,accounts.schemas}.ts`; `accounts.module.ts`; `index.ts`; `contract.ts`
- Create: `src/shared/domain/money.ts`
- Test: `test/unit/modules/accounts/{account,close-account}.test.ts`, `test/unit/shared/domain/money.test.ts`, `test/e2e/accounts.test.ts`, `test/support/in-memory/in-memory-account.repository.ts`

**Interfaces:**
- Consumes: `CurrentUser`, `AuthenticatedUser` from `modules/auth/index.js`; `UnitOfWork`; `Clock`.
- Produces from `index.ts`: `AccountsModule`. From `contract.ts`: `Account`, `AccountRepository`, `AccountNotFoundError`.
- `Money`: `static ofCents(cents: bigint): Money` (throws `INVALID_MONEY` outside 0..9007199254740991), `static operationAmount(cents: bigint): Money` (1..1_000_000_000), `plus`, `minus`, `isLessThan`, `isZero`, `cents: bigint`.
- `Account`: `static open({ id, ownerId, now })`, `static restore(snapshot)`, `debit(amount: Money): void`, `credit(amount: Money): void`, `close(now: Date): void`, `isOwnedBy(userId: string): boolean`, `snapshot()`.
- `AccountRepository`: `add(account)`, `save(account)`, `findById(id)`, `findByOwner(ownerId)`, `lockByIds(ids: string[]): Promise<Account[]>` (`SELECT ... FOR UPDATE`, ascending id order, throws when called outside a unit of work).

- [ ] **Step 1: Domain, tests first**

- debit above the balance gives `INSUFFICIENT_FUNDS` and leaves the balance unchanged; debit of the exact balance reaches 0
- credit past the maximum gives `BALANCE_LIMIT_EXCEEDED` (all `rule_violation`)
- debit, credit or close on a closed account gives `ACCOUNT_CLOSED`
- close with a balance gives `ACCOUNT_NOT_EMPTY`

- [ ] **Step 2: Persistence and HTTP, e2e first**

`accounts`: `id uuid`, `owner_id` FK `ON DELETE RESTRICT`, `status`, `balance_cents BIGINT` with `CHECK (balance_cents BETWEEN 0 AND 9007199254740991)`, `created_at`, `closed_at`, index on `owner_id`. Response: `{ id, status, balanceInCents, createdAt, closedAt }`. Open 201, list 200, get 200, close 200. Assert that another user's account and an unknown id give the same 404 body apart from `requestId`; a malformed id gives 400; the CHECK constraint refuses a negative balance written by raw SQL; closing locks the row.

- [ ] **Step 3: Run `npm run verify` and commit**

`feat(accounts): add owned accounts with a guarded balance`

---

### Task 6: Transactions module

**Files:**
- Create: `prisma/migrations/*_transactions/migration.sql`, models `Transaction`, `LedgerEntry`, `IdempotencyRecord`
- Create under `src/modules/transactions/`: `domain/{transaction,errors}.ts`; `application/{deposit,withdraw,transfer,get-statement}.use-case.ts`; `application/ports/{transaction.repository,statement.query}.ts`; `infra/{prisma-transaction.repository,prisma-statement.query}.ts`; `http/{transactions.controller,transactions.schemas}.ts`; `transactions.module.ts`; `index.ts`
- Create: `src/shared/application/idempotency.ts`, `src/shared/database/prisma-idempotency.ts`, `src/shared/http/idempotency-key.decorator.ts`
- Test: `test/unit/modules/transactions/*.test.ts`, `test/e2e/{transactions,transactions.concurrency,idempotency}.test.ts`

**Interfaces:**
- Consumes: `Account`, `AccountRepository`, `AccountNotFoundError` from `modules/accounts/contract.js`; `Money` from `shared/domain`; `UnitOfWork`; `Clock`.
- Produces: `abstract class Idempotency { abstract run<T extends JsonObject>(request: { userId: string; key: string; fingerprint: string }, work: () => Promise<T>): Promise<{ value: T; replayed: boolean }> }`. It opens the unit of work, so `work` commits together with the key.
- Movement response: `{ transactionId, type, accountId, amountInCents, balanceAfterInCents, counterpartyAccountId, createdAt }`, where the counterparty is null except for transfers. The receiver's balance is never returned.
- Statement response: `{ items: [{ entryId, transactionId, type, direction, amountInCents, balanceAfterInCents, counterpartyAccountId, createdAt }], nextCursor }`.

- [ ] **Step 1: Use cases, unit tests first with in-memory ports**

- transfer to the same account gives `SAME_ACCOUNT_TRANSFER`
- a source the user does not own, or that does not exist, gives `ACCOUNT_NOT_FOUND`; so does an unknown destination
- transfer above the balance gives `INSUFFICIENT_FUNDS` and nothing is saved on either side
- success writes one debit and one credit entry whose `balanceAfter` match the accounts
- accounts are locked through `lockByIds`, not read through `findById`

- [ ] **Step 2: Persistence**

`ledger_entries` has `sequence BIGSERIAL` (statement order and cursor), index `(account_id, sequence DESC)`, `CHECK (amount_cents > 0)`, FKs `ON DELETE RESTRICT`, and a trigger that refuses `UPDATE` and `DELETE`. `idempotency_records` has primary key `(user_id, key)`, `request_hash`, `response jsonb`, `created_at`. `Idempotency.run`: insert with `ON CONFLICT DO NOTHING` first, which makes a concurrent duplicate wait for the first commit; if nothing was inserted, read the row and either replay or throw `IDEMPOTENCY_KEY_REUSED` (`rule_violation`).

- [ ] **Step 3: HTTP, e2e first**

Movements answer 201. Missing or malformed key gives 400. `amountInCents` of `10.5`, `"100"`, `0`, `-1`, `1e21` or `1000000001` gives 400 and leaves balances unchanged. Statement: newest first, `limit` 1 to 100 default 20, cursor pages have no gaps or repeats, a malformed cursor gives 400, another user's account gives 404. The ledger trigger refuses a raw `UPDATE` and `DELETE`.

- [ ] **Step 4: v1 regressions and concurrency, against real Postgres**

- 20 concurrent deposits of 10 end at 200
- 10 concurrent withdrawals of the full balance: one 201, nine 422, balance 0
- 20 pairs of opposite transfers between A and B all succeed and the total is unchanged
- the receiver's save fails mid-transfer: 500, both balances and the ledger unchanged
- ten concurrent requests with one key: one movement, ten identical bodies, nine with `Idempotency-Replayed: true`
- same key with another amount gives 422; same key from another user is independent; a failed request can be retried with its key
- after a mixed random run of 200 operations, every balance equals the sum of its ledger entries

- [ ] **Step 5: Run `npm run verify` and commit**

`feat(transactions): add ledger, transfers and idempotent requests`

---

### Task 7: Containers and CI

**Files:**
- Create: `Dockerfile`, `.dockerignore`, `compose.yaml`, `scripts/smoke.sh`, `.github/workflows/ci.yml`, `.github/dependabot.yml`

- [ ] **Step 1: Dockerfile**

Stages `deps`, `build`, `migrate` and `runtime` on `node:26-alpine`. Runtime has production dependencies only, runs as `node`, starts `node dist/main.js` directly so SIGTERM arrives, and has a `HEALTHCHECK` on `/health/live` using Node instead of curl.

- [ ] **Step 2: compose.yaml**

`db` (`postgres:18-alpine`, volume at `/var/lib/postgresql`, healthcheck), `migrate` (runs `prisma migrate deploy` once after `db` is healthy), `api` (after `migrate` succeeds). Ports bind to `127.0.0.1`. `JWT_SECRET` comes from `.env` with no default, so compose fails when it is missing. Published ports can be overridden by variables.

- [ ] **Step 3: `scripts/smoke.sh`**

Against a base URL: ready, register, open two accounts, deposit, transfer, statement, 401 without a token. Exits non-zero on the first mismatch. Run it on the real compose stack and confirm `docker compose stop api` ends in under 5 seconds with exit code 0. Clean up only the containers this task started.

- [ ] **Step 4: CI**

On pull requests and pushes to `master`: `verify` on Node 26; `security` with gitleaks, `npm audit --audit-level=high` and a Trivy image scan failing on HIGH and CRITICAL with fixes available; `smoke` on the compose stack; `mutation` (script from Task 8) on pull requests. Every check blocks. Top-level `permissions: contents: read`, `concurrency` cancels older runs, third-party actions pinned to a commit SHA with the version in a comment. Dependabot weekly for npm, actions and docker, ignoring TypeScript 7 and Prisma 8 majors with the reason. Validate with `actionlint` in Docker.

- [ ] **Step 5: Commit** `ci: add containers, blocking checks and smoke test`

---

### Task 8: Agent rails

**Files:**
- Create: `AGENTS.md`, `CLAUDE.md` (one line: `@AGENTS.md`), `.claude/skills/{new-use-case,new-module,remove-bank-example}/SKILL.md`, `stryker.config.json`
- Modify: `package.json` (`test:mutation`), tests that let mutants survive

- [ ] **Step 1: Mutation testing**

Mutate `src/**/domain/**` and `src/**/application/**` with the unit project; `break: 80`. Run it and strengthen assertions until it passes. Do not exclude files or mutators to reach the number; list the survivors kept and why in the report.

- [ ] **Step 2: AGENTS.md, at most 80 lines**

Commands (`verify:fast` while working, `verify` before finishing), folder map, rules a reader cannot infer from code (lock order, idempotency, 404 instead of 403, revocation outside the failing transaction, ports only at real boundaries), what never to do (weaken a check to make it pass), links to the recipes. Everything already enforced by a tool is named with its command, not explained.

- [ ] **Step 3: Recipes**

Each has frontmatter `name` and `description`, exact files to create in order, one existing file to copy the shape from, required tests and the closing command.

- [ ] **Step 4: Prove the recipes**

In a temporary copy outside the repo: follow `remove-bank-example` literally and get `npm run verify` to exit 0; follow `new-module` for a tiny `notes` module and get the same. Fix the recipe wherever it was not enough. Nothing from the copies is committed.

- [ ] **Step 5: Commit** `docs: add agent guide, recipes and mutation testing`

---

### Task 9: README and study material

**Files:**
- Rewrite: `README.md`. Create: `docs/images/*`
- Create, never committed: `docs/estudos/*.md`

- [ ] **Step 1: README in English**

What it is and why, in 2 or 3 sentences; demo; stack with reasons; architecture with a Mermaid diagram and one of the transfer flow; how to run from zero (`npm ci`, `npm run setup`, `docker compose up`), environment table; tests; security table of what is covered and what is not; using it with an agent; using it as a template; decisions, trade-offs and next steps, including v1's bugs and the tests that now cover them. Every command is executed from a fresh clone and every claim is checked against the code.

- [ ] **Step 2: Images**

Screenshots of the running Swagger UI (overview and the transfer operation) saved in `docs/images/` and referenced.

- [ ] **Step 3: Study notes in Brazilian Portuguese**

Six to eight files: architecture by feature and dependency rule; money and ledger; concurrency and locks; idempotency; authentication and refresh rotation; tests that catch bugs; working with agents. Each explains the concept from zero, walks through real code from this repo, gives the alternatives, ends with review questions and official links. Confirm with `git status --short --ignored` that they are ignored.

- [ ] **Step 4: Commit** `docs: rewrite readme for v2`
