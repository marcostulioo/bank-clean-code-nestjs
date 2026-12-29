---
name: remove-bank-example
description: Delete the bank example (accounts and transactions modules, their tables, tests and smoke steps) and keep auth and every shared piece, so a new project starts from the platform alone. Use once, at the start of a project made from this boilerplate.
disable-model-invocation: true
---

# Remove the bank example

Run it on a fresh copy of the boilerplate, before any database you care about has applied the
migrations of the example: step 4 deletes two migrations instead of adding one that drops the tables.
Start from a clean tree and `npm run verify` passing. Read every step before the first edit.

What stays: `src/modules/auth` and all of `src/shared`, plus `UnitOfWork`, `Clock` and the 503 for a
database wait, which auth uses. What goes with the example, and why: `Money` and `Idempotency` have
no user outside it. Left behind they would be unused exports, and their tests only run through the
money routes. Bring them back from git history when a feature needs them.

1. Delete the example, its tests and the test helpers only it used:
   ```
   rm -r src/modules/accounts src/modules/transactions
   rm src/shared/domain/money.ts src/shared/application/idempotency.ts
   rm src/shared/database/prisma-idempotency.ts src/shared/http/idempotency-key.decorator.ts
   rm -r test/unit/modules/accounts test/unit/modules/transactions
   rm -r test/unit/shared/domain
   rm test/e2e/accounts.test.ts test/e2e/idempotency.test.ts test/e2e/transactions.test.ts test/e2e/transactions.concurrency.test.ts
   rm test/support/bank.ts test/support/in-memory/in-memory-account.repository.ts test/support/in-memory/in-memory-transaction.repository.ts
   ```
2. Unwire it. In `src/app.module.ts` remove the imports and the `imports` entries of
   `AccountsModule` and `TransactionsModule`. In `src/shared/database/database.module.ts` remove
   `Idempotency` and `PrismaIdempotency`: both imports, the provider and the export. In
   `src/app.setup.ts` remove the `IDEMPOTENCY_REPLAYED_HEADER` import and its entry in
   `exposedHeaders`.
3. Trim what only the example used. In `test/unit/shared/application/errors.test.ts` remove the
   `IdempotencyKeyReusedError` import and its test. In `test/support/locks.ts` remove `untilWaiting`
   and `holdAccount`, and the word `export` in front of `Gate` and `gate`: only `occupyPool` uses them now.
4. Database. In `prisma/schema.prisma` delete everything from `enum AccountStatus` to the end of the
   file, and the `accounts Account[]` line of the `User` model. Delete the migrations of the
   example, then rebuild the client:
   ```
   rm -r prisma/migrations/20261228140000_accounts prisma/migrations/20261228150000_transactions
   npm run db:generate
   ```
   The migration `prisma/migrations/20261228130000_auth` stays: it is the first one.
5. Smoke test, `scripts/smoke.sh`. Delete the functions `expect_header`, `json_length`,
   `expect_balance` and `expect_entries`, each with its comment. In `request`, drop the fifth
   parameter `IDEMPOTENCY_KEY`, its `key` variable and the line that sets the `Idempotency-Key` header,
   and fix the usage comment above it. Rename `new_key` to `random_hex` (it only makes unique emails now),
   with the comment above it: "Prints a random hex value, so that each run registers a different email."
   Replace everything after `step 'register and login'` with:
   ```
   request GET /v1/auth/me "$TOKEN"
   expect_status 200 'read the current user'
   expect_field 'read the current user' email "$EMAIL"
   step 'current user'

   request GET /v1/auth/me
   expect_status 401 'current user without a token'
   step 'no token, no access'

   echo 'smoke passed'
   ```
6. Documents. Rewrite `README.md` for the new project: what it is, how to run it, how to test it.
   Keep the sections that still hold (running it, environment variables, tests, working with an agent,
   the known limits of auth and the database) and drop the rest. Delete the folders `docs/images`
   (screenshots of the bank) and `docs/superpowers`: it records the design of the boilerplate, bank included. In `AGENTS.md` delete the section "Bank
   example rules" (it is the last one) and the bullet of this recipe in "Recipes". In
   `.claude/skills/new-use-case/SKILL.md` delete the numbered step that starts with "Bank example"
   and renumber the step after it. Then delete this recipe: `rm -r .claude/skills/remove-bank-example`.
7. Check that the example is gone. This search must print nothing but prose about an unknown email
   in `src/modules/auth/application/ports/password-hasher.ts`:
   ```
   grep -rniE "account|ledger|idempot|money|deposit|withdraw|transfer" src test scripts prisma README.md AGENTS.md .claude --exclude-dir=generated --exclude-dir=fixtures
   ```
   The folders under `test/arch/fixtures` keep the names `accounts` and `transactions` on purpose:
   they are small made-up trees that prove each boundary rule, and import nothing of the real code.
8. Rename. `bank` is also the name of the project. If you started its stack, run
   `docker compose down --volumes` first: it deletes the local database, and once `compose.yaml` has
   the new name, or `.env` is gone, compose no longer finds the old one. Then pick your name
   (lowercase letters and digits: it becomes the database user and name) and replace `bank` and `Bank` in `package.json` (`name`),
   `compose.yaml` (project, database user and name, URLs), `.env.example`, `scripts/setup.mjs` (the
   pattern that writes the password into `DATABASE_URL`), `src/shared/config/env.schema.ts` (default
   JWT issuer and audience), `src/shared/http/openapi.ts` (title), `.github/workflows/ci.yml` (image
   tags), `test/support/test-config.ts`, `test/unit/shared/config/env.schema.test.ts`,
   `test/e2e/platform.test.ts` and `test/unit/shared/logging/error-serializer.test.ts`. The database
   user, name and URLs must agree across `compose.yaml`, `.env.example` and `scripts/setup.mjs`. Then
   run `npm install --package-lock-only` to rename the project in `package-lock.json`. The untracked
   `.env` still holds the old database user and name, so delete it and run `npm run setup` again
   (keep a copy of any other value you changed in it). Now search:
   ```
   grep -rliIw bank . --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=generated --exclude-dir=fixtures --exclude-dir=.stryker-tmp --exclude-dir=reports --exclude-dir=dist
   ```
   It must print nothing.
9. Close with `npm run format`, `npm run verify`, `npm run test:mutation`, and, with Docker, a run of
   the smoke test against the stack: `docker compose up --detach --build --wait` then `scripts/smoke.sh`,
   then `docker compose down --volumes`.
