---
name: new-module
description: Create a new feature module under src/modules with its table, migration, domain, use cases, Prisma repository, routes and tests. Use when the work needs its own entity or table. For one more operation on an existing module, use new-use-case instead.
---

# New module

Shape to copy: `src/modules/auth/auth.module.ts` (how a module wires ports, adapters and use
cases). Read it, then the files next to it that your module also needs.

Replace `<name>` with the module folder (lowercase, one word, `notes`) and `<Entity>` with the
singular entity (`Note`). A module folder holds only the folders `domain`, `application`, `infra`
and `http`, plus three files, all named in the steps below; `npm run arch` fails on anything else.
Run `npm run verify:fast` after each step.

1. Table in `prisma/schema.prisma`: a `// <name>` comment above the model, ids as
   `@id @db.Uuid`, columns with `@map("snake_case")`, times as `@db.Timestamptz(3)`, the table
   with `@@map("<name>")`. A row owned by a user gets `ownerId`, a relation to `User` with an `onDelete` you chose on
   purpose (`Cascade` deletes the rows with the user), and the opposite field in the `User` model
   (`notes Note[]`); Prisma refuses the schema without it. Copy the style of the `User` model. A rule Prisma cannot express (CHECK) is added by hand in step 2.
2. Migration, against the compose database:
   ```
   npm run setup
   docker compose up --detach --wait db
   npm run db:migrate -- --create-only --name <name>
   ```
   `npm run setup` writes `.env` once. When port 5432 is taken, set `DB_PORT` in `.env` and use
   the same port in `DATABASE_URL`. `--create-only` writes
   `prisma/migrations/<timestamp>_<name>/migration.sql` without applying it. Read the SQL and add the
   hand-written constraints for the invariants of the entity (a CHECK) at its end. Then run
   `npm run db:migrate`, which applies it, then `npm run db:generate` for the client (Prisma 7 does
   not generate after a migration), and commit the migration folder.
   A migration that was applied is never edited afterwards. The e2e tests run every migration on a
   fresh database, so they pick it up without a change.
3. Domain: `src/modules/<name>/domain/<entity>.ts` (the entity and its rules, no imports from
   outside `domain` and `src/shared/domain`) and `src/modules/<name>/domain/errors.ts`
   (`DomainError` subclasses, each with a unique `code` and a `kind`).
4. Application: the port `src/modules/<name>/application/ports/<entity>.repository.ts` (an
   abstract class, which is also the DI token) and one use case per operation, each as in
   `.claude/skills/new-use-case/SKILL.md`, steps 3 to 5 (test first).
5. Infra: `src/modules/<name>/infra/prisma-<entity>.repository.ts`, an `@Injectable()` class that
   extends the port and reads the table through `PrismaService` (`src/shared/database/prisma.service.ts`).
   Map rows to entities in the repository, and turn a unique or foreign key violation into a domain error.
6. HTTP: `src/modules/<name>/http/<name>.schemas.ts` and `src/modules/<name>/http/<name>.controller.ts`,
   as in step 6 of the new-use-case recipe. Put `@ApiBearerAuth()` on the controller class.
7. Module file `src/modules/<name>/<name>.module.ts`: `controllers`, the port bound to its adapter
   (`{ provide: <Port>, useClass: Prisma<Entity>Repository }`) and every use case with
   `provideUseCase`. Then `src/modules/<name>/index.ts` exporting the Nest module. Add
   `src/modules/<name>/contract.ts` only when a use case of another module must import something of
   yours; it re-exports only from your own `domain` and `application`.
8. Register: add the module to the `imports` of `src/app.module.ts`, importing it from
   `./modules/<name>/index.js`. Only then do the routes exist.
9. Test doubles and tests: `test/support/in-memory/in-memory-<entity>.repository.ts` (copy the shape
   of the fakes in `test/support/in-memory/auth.ts`), unit tests for every use case and for each method of the entity (the one that rebuilds it from a
   stored row too: a fake repository never calls it), and
   `test/e2e/<name>.test.ts` (copy the `beforeAll` and `afterAll` of `test/e2e/auth.test.ts`;
   sign users up with `signUp` from `test/support/auth.ts`). Include a test that a second user
   gets 404 for the first user's row, if rows have owners.
10. What picks the routes up without a change: the route protection test in `test/e2e/auth.test.ts`
    reads every route Nest registered and expects 401 without a token, so a route with a
    forgotten guard fails. The OpenAPI document at `/docs-json` lists a route when its method has
    `@ApiOkResponse({ standardSchema })` or `@ApiCreatedResponse({ standardSchema })`; nothing fails
    when a route is missing from it, so assert in your e2e test that `/docs-json` has your paths. A
    route that has to be public gets `@Public()` and an entry in `PUBLIC_ROUTES` in `test/e2e/auth.test.ts`.
11. Close with `npm run verify`, then `npm run test:mutation`.
