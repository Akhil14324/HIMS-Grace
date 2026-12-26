# Step 2b: database, schema, migrations, seed

**Status (2026-12-24): complete. Migrated, seeded and tested on the local PostgreSQL 18.7.**

## What exists

| Item | Where |
| --- | --- |
| Schema, 44 tables | `prisma/schema/` (one file per area since 2026-12-27) |
| Migrations: tables, then hand-written rules and grants | `prisma/migrations/` |
| Fictional seed, safe to repeat, local databases only | `prisma/seed.ts` |
| Database users, databases and `.env` | `scripts/setup-local-db.ps1` |
| Constraint and permission tests (22) | `tests/db/`, run with `npm run test:db` |

## Seeded data (`hims_dev`)

| Data | Records |
| --- | --- |
| Hospitals, branches | 2, 3 |
| Modules and platform capabilities | 45 + 9 |
| Departments | 300: all 100 of [DEPARTMENT_CATALOGUE.md](DEPARTMENT_CATALOGUE.md) in each branch, 10 switched on |
| Department–module links | 45 |
| Services, service routing entries | 5, 15 |
| Routing rules, steps | 3, 9 |
| Locations | 3 |
| Patients (fictional, including two look-alikes) | 8 |
| Users, roles | 0: steps 2c and 2d (the role matrix needs review, D5) |

The other 90 departments are switched off (`isActive = false`). The overlapping pairs noted in the
catalogue need review before both of a pair are switched on.

## Verified on PostgreSQL 18.7 (2026-12-24)

- Both migrations applied to empty `hims_dev`, `hims_test` and `hims_shadow`; no drift
- `npm run test:db` also replays the migrations on the shadow database. The first run of that
  replay failed (migration 2 assumed Prisma's own table exists); fixed before the first commit
- The seed ran twice with the same counts
- 44 tables, 103 foreign keys, 18 CHECK and 1 exclusion constraint, 8 triggers, 6 sequences,
  extensions `pg_trgm` and `btree_gist`
- 22 database tests, including refusals with the real `hims_app` login
- Neither `hims_app` nor `hims_migrator` is a superuser

Not covered: not every CHECK constraint and foreign key has its own behaviour test.

## Set up another computer

1. Install PostgreSQL 18 (<https://www.postgresql.org/download/windows/>), choosing your own
   superuser password.
2. Create the database users, databases and `.env` (asks for that password):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-local-db.ps1
```

3. Restart the PostgreSQL service (as administrator) so it listens on this computer only.
4. Migrate, seed and test:

```powershell
npm run db:migrate
```

```powershell
npm run db:seed
```

```powershell
npm run test:db
```

For a later schema change use `npx prisma migrate dev`, and never edit an applied migration.
The server running migrations needs a role named `hims_app` first (also on Railway).

## Where this differs from the data model

- The sign-in tables follow Better Auth 1.7.32: `account.password` (not `passwordHash`), and
  `two_factor` has its verification and lock-out fields.
- `createdById` and `updatedById` have no foreign keys.
- The seed connects with Prisma directly, because `getDb()` is server-only.

## Assumed, please confirm

- D6: Patient IDs look like `HSP-000101`.
- D1: both demo hospitals belong to one installation.
- D9: your team accepts PostgreSQL, Prisma 7 and one application.

## Note

`prisma migrate diff` prints nothing and exits 0 when no datasource URL is set. Check that
output is non-empty rather than trusting the exit code.
