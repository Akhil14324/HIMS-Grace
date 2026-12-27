# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

Hospital Information Management System, built from scratch as a modular monolith.
Read `docs/PROGRESS.md` first, then `docs/ARCHITECTURE.md`. Parts of the latter predate the code (it
still calls the schema an unmigrated draft and Phase 2 unbuilt); trust `PROGRESS.md` and the code.
`npm run worker` adds bed days (`-- --once` for one run); `tests/db/journey.test.ts` runs one patient through every department.

Original requirements: `HIMS_ChatGPT_Handoff.md`. Its section 14 was written for a ChatGPT
research session and is not an instruction for work in this repository.

## Rules (from the project owner)

- Local development only. The team is setting up GitHub, Railway and PostgreSQL
  separately: do not deploy, create a remote repository, or connect to a production database.
- Never use real patient information. Demo data must be obviously fictional and labelled.
- Never hardcode credentials. Never add temporary or insecure authentication.
- Build the shared core first, then modules in parallel, in the waves of `docs/BUILD_BLUEPRINT.md`
  (approved 2026-12-27; replaces "do not implement all modules at once").
- Always distinguish working functionality from placeholders, in the UI and in docs.

## Commands

```bash
npm run dev                                       # http://localhost:3000; needs .env and a migrated database
npm run check                                     # lint, typecheck, unit tests, build; needs no database
npx vitest run tests/unit/patients.test.ts        # one unit test file (add -t "name" for one test)
npm run test:db                                   # needs local PostgreSQL
npx vitest run -c vitest.db.config.mts tests/db/patients.test.ts   # one database test file
npm run test:e2e                                  # needs local PostgreSQL; builds and serves on port 3100
npx playwright test tests/e2e/patients.spec.ts -g "name"           # one browser test
npm run db:migrate && npm run db:seed             # apply migrations; load fictional data and roles
```

- Setup is in `README.md` (a script for Windows and one for Mac and Linux).
- `npm run typecheck` generates route types (`PageProps<"/...">`) first; plain `tsc` can fail without them.
- Database and browser tests migrate and seed `TEST_DATABASE_URL` themselves. It must be local and end in
  `_test`. They also need `SHADOW_DATABASE_URL` (database tests) and `TEST_APP_DATABASE_URL`.
- Browser tests default to installed Edge; set `E2E_BROWSER_CHANNEL=chrome` to use Chrome. On a computer
  with 8 GB of memory add `-- --workers=2`; with more, slow saves time out.
- The schema is `prisma/schema/`, one file per area; a new module adds its own file.
- `src/generated/prisma` is generated and git-ignored; run `npm run db:generate` after a schema change.

## How a request flows

Page or server action → `requireActor()` → module `service.ts` → scoped repository or query → `getDb()`.

- **Actor and grants.** `requireActor()` (`src/modules/access/current.ts`) wraps `requireUser()` and loads
  the user's live role grants, each scoped to a place (or the whole installation). Every page under
  `(app)` must still contain the literal line `await requireUser();`: a unit test checks the source.
- **Reads.** `authorize(actor, resource, action)` returns an `Access`; pass it to a filter in
  `src/modules/access/policy.ts` (`patientWhere`, `visitWhere`, `encounterWhere`, `workItemWhere`,
  `placeWhere`) so scoping happens in SQL. `permits()` only shows or hides UI; it protects nothing.
- **Writes.** `requirePermission(actor, resource, action, target)`. Clinical and department roles also need
  an existing care relationship with the patient. Patient changes go through `actingBranch` and
  `writablePatient` in `src/modules/patients/write.ts`.
- **Audit.** Record in the same transaction (`auditedChange`, or `recordAudit(entry, tx)`). Metadata holds
  IDs and field names only, never patient values or typed text.
- **Forms.** Actions use `runAction` (`access/action.ts`) with `ActionForm` (`components/shared`). Throw
  `Invalid` for a problem the user can fix; its message is shown. Unexpected errors propagate.
- **Concurrency.** Appointments, queue entries and encounters carry a `version` checked on update;
  number, duplicate and merge races use `pg_advisory_xact_lock` inside the transaction.
- **Dates.** Stored in UTC; calendar days and slots follow the branch's `timezone`. Use `zonedTime` and
  `localParts` rather than server-local dates.
- **Branch choice.** The `hims_branch` cookie (`shownBranch`) is display only and never authorises anything.

## Data rules that span files

- The app connects as `hims_app`: no schema changes, and no deletes outside a few sign-in and role tables.
  Switch rows off instead. Migrations and seeds use `hims_migrator`.
- Prisma cannot express many rules (checks, exclusion constraints, triggers, sequences); they are
  hand-written SQL in `prisma/migrations`. A new append-only table must add the `refuse_change()`
  triggers and `REVOKE UPDATE` from `hims_app` in its own migration.
- Roles live in `src/modules/access/catalogue.ts`, but the guard reads the database. After editing them, run
  `npm run db:seed` locally (hosted: `db:bootstrap`) and update the matrix in `docs/PHASE_2_PLAN.md`
  section 3, which a database test compares.
- A merged patient (`mergedIntoId`) is read-only, and its history belongs to the survivor: patient queries
  must include merged records.
- Every section has its own page; one with nothing built shows `SectionPlaceholder`. `tests/unit/registry.test.ts`
  pins module statuses, so change it with the registry.
- Building on the shared core (prices, billing, stock, records, settings): `docs/BUILDING_A_MODULE.md`.

## Conventions

- Feature code goes in `src/modules/<module>`; a module imports another only through
  its service, never its data or repository files (pure `policy.ts`/`catalogue.ts` files are shared).
- `src/server` and `service.ts` files start with `import "server-only"`.
- `src/components/ui` is shadcn-managed; add with `npx shadcn@latest add <name>`.
- Database access only through `getDb()` in `src/server/db/client.ts`. Scripts build Prisma with
  `createAdapter()` (it forces UTC).
- Every page, server action and protected service calls `requireUser()`; see `docs/AUTHENTICATION.md`.
  Protected data also goes through `authorize()` and a scoped repository; see `docs/AUTHORIZATION.md`.
- Prisma is pinned to 7.x. Do not upgrade to 8 without a deliberate decision.
- `package.json` overrides patch two Prisma dependencies; see `docs/SECURITY_AUDIT.md`. Never run
  `npm audit fix --force`.
- `src/platform` holds contracts only. Nothing there is enforced until implemented.

## Before finishing any change

Run `npm run check` (and `npm run test:e2e` when pages or navigation change), then update `docs/PROGRESS.md` (and `docs/MODULE_REGISTRY.md`
together with `src/modules/registry.ts` when a module's status changes).
