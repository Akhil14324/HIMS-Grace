# Step 2b preparation: database, schema, migrations, seed

**Not started. Waiting for approval. Nothing has been installed.**

## This computer (checked 2026-12-24)

| Item | Result |
| --- | --- |
| PostgreSQL | Not installed. No programs, service or listener on port 5432 |
| Leftover | `C:\Program Files\PostgreSQL\17\data` exists (folder dated 2026-12-22). It may hold data from an earlier install. **Do not delete or reuse it without the owner's say** |
| Docker | Not installed |
| winget | Available |

## Recommended setup

PostgreSQL 18, installed natively, in its own folder (the version 17 leftover is not touched).
Confirm that the team's Railway database uses the same major version.

Run in a terminal; it needs administrator approval:

```powershell
winget install -e --id PostgreSQL.PostgreSQL.18 --interactive
```

`--interactive` lets you choose the superuser password yourself. Do not accept a default
password. Keep port 5432. Afterwards set `listen_addresses = 'localhost'` in
`postgresql.conf` and restart the service.

Then, in `psql` as the superuser (`\password` prompts, so no password is stored in a file):

```sql
CREATE ROLE hims_migrator LOGIN;
CREATE ROLE hims_app LOGIN;
\password hims_migrator
\password hims_app
CREATE DATABASE hims_dev OWNER hims_migrator;
CREATE DATABASE hims_test OWNER hims_migrator;
CREATE DATABASE hims_shadow OWNER hims_migrator;
```

`.env` (git-ignored; fill in your own passwords):

```
DATABASE_URL=postgresql://hims_app:<password>@localhost:5432/hims_dev
MIGRATION_DATABASE_URL=postgresql://hims_migrator:<password>@localhost:5432/hims_dev
SHADOW_DATABASE_URL=postgresql://hims_migrator:<password>@localhost:5432/hims_shadow
TEST_DATABASE_URL=postgresql://hims_migrator:<password>@localhost:5432/hims_test
```

## Work in step 2b

1. Point `prisma.config.ts` at the migration and shadow URLs; update `.env.example`.
2. Replace the draft `schema.prisma` with the approved data model.
3. First migration, then hand-written SQL: CHECK constraints, append-only triggers,
   extensions (`pg_trgm`, `btree_gist`), grants for `hims_app`.
4. Idempotent seed that refuses to run in production.
5. Constraint tests against `hims_test`.

## Fictional seed data

| Data | Content |
| --- | --- |
| Organisation | The current demo selector: Sunrise (Main Campus, North Clinic) and Lakeview (City Centre), as one fictional group |
| Modules | 45 modules and 9 platform capabilities from the registry |
| Departments | About 10 per branch from [DEPARTMENT_CATALOGUE.md](DEPARTMENT_CATALOGUE.md); all 100 available as templates |
| Services and routing | A few examples (blood count, X-ray, theatre booking with several tasks) |
| Patients | The 6 demo patients, renumbered in the `HSP-` format, plus a duplicate pair for testing |
| Users | None. Accounts arrive with authentication in step 2c |

## Needed before starting

- Approval to install PostgreSQL 18.
- D6: `HSP-000125` as the Patient ID format.
- D9: team confirmation of PostgreSQL, Prisma 7 and a single application.
- Whether the version 17 folder can be ignored.
- D1 check: may both demo hospitals be seeded as one organisation?

## Note

`prisma migrate diff` prints nothing and exits 0 when no datasource URL is set. Check that
output is non-empty rather than trusting the exit code.
