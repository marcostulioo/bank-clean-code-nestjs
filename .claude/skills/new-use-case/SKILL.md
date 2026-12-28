---
name: new-use-case
description: Add one business operation (use case, route and tests) to a module that already exists under src/modules. Use for a new endpoint or business rule in an existing module. For a new feature area with its own table, use new-module instead.
---

# New use case

Shape to copy: `src/modules/auth/application/logout.use-case.ts` (a plain class that uses a
`UnitOfWork` and ports). Its test: `test/unit/modules/auth/session.test.ts`. Read both first.

Replace `<module>` with the folder in `src/modules` and `<action>` with a verb phrase in kebab case
(`close-note`). Run `npm run verify:fast` after each step, so a mistake shows up where it was made.

1. Rules first. A rule about one entity is a method of that entity in
   `src/modules/<module>/domain/<entity>.ts`. A new refusal is a `DomainError` subclass in
   `src/modules/<module>/domain/errors.ts` with a `code` that no other error uses (UPPER_SNAKE) and
   a `kind` (`validation`, `unauthenticated`, `forbidden`, `not_found`, `conflict` or
   `rule_violation`). The kind decides the HTTP status; do not pick one yourself. `forbidden` is for
   an action the caller may not do on a resource they may see (a role check); nothing uses it yet. A
   resource of someone else is never `forbidden`: it is `not_found`, the same error as a missing one.
2. Ports. When the use case needs a query the repository lacks, add an abstract method to the port
   in `src/modules/<module>/application/ports/`, implement it in
   `src/modules/<module>/infra/prisma-<name>.repository.ts`, and add it to the fake in
   `test/support/in-memory/`. Inside a unit of work a repository reads `this.prisma.client` and
   `this.prisma.transaction`; a lock or a write that only makes sense in a unit uses `transaction`,
   which throws outside one. A new table or column is a migration: follow step 2 of the new-module recipe.
3. Unit test, written before the code: `test/unit/modules/<module>/<action>.test.ts`. Cover the
   success, every refusal (`rejects.toMatchObject({ code, kind })`), that a refusal leaves the
   stored data unchanged, and each branch of the use case.
4. Use case: `src/modules/<module>/application/<action>.use-case.ts`. A plain class with no
   decorator, ports in the constructor as `private readonly`, and one public method `execute`.
   It imports only `domain`, `application`, `src/shared/domain`, `src/shared/application` and the
   `src/modules/<other>/contract.ts` of another module. A write that must be atomic, or that needs a row lock, runs
   inside `this.uow.run(...)`; an operation that has to change a row only after a check reads it
   without a lock first, then locks and checks again inside the unit. If the ownership check must
   answer with the error code of your resource, write it in the use case, with one error for both
   cases: `if (row === undefined || !row.isOwnedBy(userId)) throw new <Resource>NotFoundError();`.
5. Wire it: add `provideUseCase(<Class>, [<one token per constructor argument, in order>])` to the
   module file `src/modules/<module>/<module>.module.ts`.
6. HTTP, only if the use case has a route. In `src/modules/<module>/http/<module>.schemas.ts` add a
   `z.strictObject` for the body (unknown fields are refused), a schema for the response and the
   `z.infer` types. In `src/modules/<module>/http/<module>.controller.ts` add a method that
   validates with `@Body({ schema })`, `@Query({ schema })` or `@Param('id', { schema })`, calls
   `execute`, and builds the response field by field (never spread an entity). Give it
   `@ApiOkResponse({ standardSchema })`, `@ApiCreatedResponse({ standardSchema })` or
   `@ApiNoContentResponse()`, which is what puts it in the OpenAPI document. A route that does not
   fit the existing controller (another path prefix, such as a child of another module's resource)
   gets its own controller class in `src/modules/<module>/http/`, listed in `controllers` of the
   module file; take the parent's id schema from that module's `src/modules/<other>/index.ts`. Leave the route private. `@Public()` is only for a route that must
   work without a token; add it to `PUBLIC_ROUTES` in `test/e2e/auth.test.ts` on purpose.
7. End-to-end test in `test/e2e/<module>.test.ts` (copy the `beforeAll` and `afterAll` of
   `test/e2e/auth.test.ts`): the success through HTTP, one refusal as `application/problem+json`
   with its `code`, the answer 401 without a token, and that `/docs-json` lists the route under
   `paths`. The route protection test in `test/e2e/auth.test.ts` already covers the new route
   without a change, because it reads the routes Nest registered and expects 401 without a token.
8. Bank example: a route that moves money copies `postDeposit` and the private `once` of
   `src/modules/transactions/http/transactions.controller.ts`: it requires `Idempotency-Key`
   (`@IdempotencyKey()`, `@ApiIdempotencyKey()`) and runs the use case inside `Idempotency.run`. The
   fingerprint is `JSON.stringify` of an array: the operation name, the ids from the path, then the
   validated body values, all parsed (never raw text), so another spelling of the same request is
   the same request. Amounts: see the bank rules in `AGENTS.md`.
9. Close with `npm run verify`, then `npm run test:mutation`. Every mutant of the new use case
   must be killed: add the missing assertion, never an exclusion or a lower threshold.
