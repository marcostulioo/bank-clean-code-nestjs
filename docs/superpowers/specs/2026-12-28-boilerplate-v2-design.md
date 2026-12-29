# Boilerplate v2 — design

## Intent

A NestJS starter that coding agents can extend safely. Generating files is cheap now; what is
scarce is consistency and correctness. So the product is the rails: rules an agent can read, and
checks that fail when a rule is broken. A small bank is the reference example because moving money
forces the hard parts (transactions, concurrency, idempotency, ownership) into the open.

Success: a new use case or module can be added by following one recipe, and `npm run verify` tells
the author, human or agent, whether it is right.

## What v1 taught us

v1 (tag `v1`) had 73 passing tests and 100% coverage while a negative transfer stole money, ten
concurrent withdrawals of the full balance all succeeded, a mid-transfer failure lost money, and
removing the balance check failed no test. Every one of those is a regression test in v2.

## Goals

- Clean Architecture organised by feature, with boundaries enforced by tooling.
- Complete base for an app: auth, ownership, rate limiting, security headers, validation, config,
  logs, health, graceful shutdown, OpenAPI, Docker, CI.
- One command that verifies everything.

## Non-goals (first version)

Social login, MFA, email, password reset, queues, UI, Redis, multi-currency, admin roles.

## Anti-goals

- A template so full that the first job is deleting things.
- Rules that exist only in prose.
- Interfaces with one implementation and no real boundary behind them.

## Approaches considered

| Approach | Trade-off |
|---|---|
| **A. By feature, layers inside (chosen)** | An agent works in one folder and the example can be deleted by module. Needs lint rules to stop modules reaching into each other. |
| B. By layer (v1's shape) | Well known, but one feature is scattered over four trees. |
| C. Plain Nest (controller, service, ORM) | Fewest files, but business rules end up tied to the framework. |

## Stack

Newest stable versions that work together, checked in a throwaway spike on 2026-12-28.

| Choice | Why |
|---|---|
| Node 26 LTS in Docker and CI, `engines >=24.11` | current LTS; 24 still supported |
| NestJS 12.7 with `@nestjs/platform-node` | runs on `node:http`, no Express or Fastify; becomes the default in Nest 13 |
| TypeScript 6.0 (not 7) | `typescript-eslint` 8.77 requires `<6.1.0` |
| Prisma 7.10 with `@prisma/adapter-pg` (not 8) | 8 is a rewrite whose first stable is days old; 7 is supported |
| PostgreSQL 18 | row locks and constraints are the core of the example |
| Zod 4 | one schema validates the request and feeds OpenAPI |
| Vitest 5, Testcontainers, Stryker | real database in tests; mutation testing instead of trusting coverage |
| ESM, `strict` TypeScript | default for new Nest projects |

## Structure

```
src/
  main.ts  app.module.ts  app.setup.ts
  shared/{domain,application,config,database,http,logging,health}
  modules/
    auth/          domain application infra http  auth.module.ts  index.ts
    accounts/      domain application infra http  accounts.module.ts  index.ts
    transactions/  domain application infra http  transactions.module.ts  index.ts
test/{unit,e2e,arch,support}
```

### Boundary rules (enforced, build fails)

1. `domain` imports only its own `domain` and `shared/domain`. No npm packages.
2. `application` imports only `domain`, `application`, their `shared` counterparts and another
   module's `contract.ts`. No Nest, Prisma or Zod.
3. `http` never imports `infra`, and `infra` never imports `http`. In a module, only `infra` imports
   `shared/database` or the generated Prisma client.
4. A module exposes at most two files: `index.ts` (its Nest module and HTTP helpers) and
   `contract.ts` (framework-free: entities, ports and errors other use cases may build on).
   `contract.ts` re-exports only from its own `domain` and `application`.
5. `shared/domain` and `shared/application` follow rules 1 and 2. `shared` never imports `modules`.
6. No cycles.
7. `process.env` is read only in `src/shared/config`.

Ports are abstract classes, so the type is also the DI token. They exist only at a real boundary
(database, hashing, tokens, clock). Use cases have no interface of their own. Use cases are plain
classes wired in the module file through one typed helper.

## Behaviour

### Errors

Domain errors carry a stable `code` and a `kind`; only the HTTP filter knows status codes.
Responses are RFC 9457 `application/problem+json`:
`{ type, title, status, code, detail, requestId, errors? }`. Unknown errors return 500 with a
generic detail, and the cause goes only to the log. The OpenAPI document gives every operation a
`default` response with this body, added after the document is built, so a new route cannot miss it.

| kind | status |
|---|---|
| validation | 400 |
| unauthenticated | 401 |
| forbidden | 403 |
| not_found | 404 |
| conflict | 409 |
| rule_violation | 422 |
| (not a domain error) waited too long for a database connection or a lock inside a unit of work | 503 |

The 503 has the code `SERVICE_UNAVAILABLE` and a `Retry-After` header. It means that the work gave up
before its commit and that nothing was kept, so retrying is safe, and for the money routes the retry
must send the same `Idempotency-Key`. A commit that fails without an answer is a 500 instead, because
its outcome is unknown; there too, a retry with the same key is safe and settles it. The rule covers
only waits inside a unit of work. A read outside one still answers 500 when it gets no connection within
10 s or its statement is stuck for 9 s, for example behind a table lock; a row lock does not block it.

### Auth

- `POST /v1/auth/register`, `/login`, `/refresh`, `/logout`, `GET /v1/auth/me`.
- Every route is private unless marked `@Public()`.
- Argon2id (`m=19456, t=2, p=1`). Password 12 to 128 characters. Email trimmed and lowercased.
- Access token: JWT HS256, 15 minutes (configurable up to 1 day), `iss` and `aud` checked, algorithm pinned.
- Refresh token: 32 random bytes, only its SHA-256 is stored, 7 days (configurable up to 1 year), rotated on each use. Reusing
  a spent token revokes the whole family, and that revocation must be committed even though the
  request fails.
- Login answers the same way, with the same work done, for unknown email and wrong password.
- Accepted trade-offs: register reveals that an email exists (409), and an access token stays valid
  until it expires after logout. Login attempts are limited per IP only, because a limit per
  account would let anyone lock a victim out; an application at risk of distributed guessing should
  add a second factor or a risk-based check.

### Accounts

- `POST /v1/accounts`, `GET /v1/accounts`, `GET /v1/accounts/:id`, `POST /v1/accounts/:id/close`.
- An account belongs to one user. Someone else's account answers 404, not 403, so ids are not confirmed.
- Accounts are closed, never deleted, and only with a zero balance. History is kept.
- Accepted trade-off: there is no cap on accounts per user, and the list is not paginated. It returns `{ items }`, so a cursor can be added without breaking clients.

### Transactions

- `POST /v1/accounts/:id/deposits`, `/withdrawals`, `/transfers`, `GET /v1/accounts/:id/statement`.
- Money is an integer number of cents: `bigint` in the domain, `BIGINT` in the database, a JSON
  integer named `amountInCents` at the edge. One operation: 1 to 1,000,000,000 cents. A balance is
  between 0 and 9,007,199,254,740,991, enforced by the entity and by a CHECK constraint.
- Each operation runs in one database transaction: lock the accounts with `SELECT ... FOR UPDATE`
  in ascending id order, apply the rule in the `Account` entity, save, write the ledger.
- The ledger is append-only: one entry per side with the balance after it. For every account, the
  sum of entries equals the balance.
- Statement: newest first, cursor pagination, `limit` 1 to 100, default 20.
- Accepted trade-off: a transfer tells the sender when the destination account is closed
  (`DESTINATION_ACCOUNT_CLOSED`, while a closed source is `ACCOUNT_CLOSED`) or would
  pass the maximum balance. The sender needs an answer they can act on, and must already hold the id
  of that account to get it.

### Idempotency

The three money routes require `Idempotency-Key` (8 to 64 of `A-Z a-z 0-9 _ -`). The key is stored
per user in the same database transaction as the money movement. Same key and same request returns
the original response with `Idempotency-Replayed: true`. Same key with a different request returns
422. A request that failed stores nothing, so it can be retried.

Accepted trade-off: keys never expire, so the table grows with every movement. An application with
high volume should add a cleanup job with a retention period, longer than its clients keep retrying.

### Platform

- Config is parsed once with Zod and the process refuses to start when it is invalid. `JWT_SECRET`
  needs 32 characters and known placeholders are refused in every environment.
- Rate limit per IP: 100 per minute globally, 5 per minute on login and register. In-memory, so
  more than one instance needs shared storage; this is documented.
- Helmet, CORS closed unless origins are listed, 100 kB body limit, unknown body fields refused.
- JSON logs with a request id (also returned as `X-Request-Id`), no passwords, tokens or
  `Authorization`. The address logged is the one the rate limit counts. A request refused before the
  request logger runs, such as one with malformed JSON, gets one line with its id, status and code.
- `GET /health/live` and `GET /health/ready` (checks the database), outside versioning and rate limit.
- Graceful shutdown. OpenAPI at `/docs`, off in production by default.

## Verification

`npm run verify` runs format, lint, types, architecture, unit, e2e and build. CI runs the same
command plus blocking security scans and a container smoke test. Mutation testing covers `domain`
and `application` with a minimum score of 80.

## Agent support

`AGENTS.md` (short: commands, map, rules that code cannot show), `CLAUDE.md` pointing to it, and
recipes in `.claude/skills/` for a new use case, a new module and removing the bank example.
