# Backend setup and deployment

For the team hosting the database and application. **HIMS is not ready for real use**: use fictional
data only. The hosted database (Supabase) has been migrated and bootstrapped; the application on
Railway has not yet been confirmed working against it. No Railway configuration is in this repository.

## Read this first

A hosted database is prepared in two steps, both run by a person on your team: apply the migrations,
then run the [production bootstrap](#production-bootstrap). The demo seed (`npm run db:seed`) and
`npm run auth:create-admin` **refuse any database that is not on the same computer**
(`prisma/local-only.ts`). That is deliberate. Do not remove the check, and do not copy a local
database to the server.

## Requirements

| Item | Version |
| --- | --- |
| Node.js | 22.18+, 24.11+ or 26+ (`engines` in `package.json`) |
| PostgreSQL | 18 (developed and tested on 18.7; other versions are untested) |
| PostgreSQL extensions | `pg_trgm`, `btree_gist` (created by the second migration) |

## PostgreSQL

The application and the migrations use **different logins**:

| Login | Used by | Rights |
| --- | --- | --- |
| `hims_migrator` | `npm run db:migrate` | Owns the database and schema |
| `hims_app` | The running application | Reads and writes rows; cannot change the schema, delete records or edit audit and history tables |

The role **`hims_app` must exist, with exactly that name, before the first migration**: the
migrations grant rights to it. Do not run the application as the owner or as a superuser, because
that removes the database-level protection of audit, history and consent records.

On a new server, as a superuser (in `psql`; `\password` prompts and keeps the password out of files
and history):

```sql
CREATE ROLE hims_migrator LOGIN;
CREATE ROLE hims_app LOGIN;
\password hims_migrator
\password hims_app
CREATE DATABASE hims OWNER hims_migrator;
```

`hims_migrator` must be allowed to create the two extensions (both are "trusted" extensions, so
database ownership is enough on a standard PostgreSQL).

Keep development, test and production databases separate. Take backups and test a restore before
storing anything that matters: see [OPERATIONS.md](OPERATIONS.md). Nothing does it automatically.

For a local development machine, `scripts/setup-local-db.ps1` (Windows) or `scripts/setup-local-db.sh`
(Mac, Linux) does all of this and writes `.env`
(see the [README](../README.md)).

## Environment variables

Names and placeholders are in [`.env.example`](../.env.example). Set real values in the host's
variable store, never in Git.

| Variable | Where | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | Application | `hims_app` login |
| `BETTER_AUTH_SECRET` | Application | At least 32 characters of random text. Generate a new one per environment |
| `BETTER_AUTH_URL` | Application | The public address, e.g. `https://hims.example.org`. With `https`, cookies are marked Secure |
| `MIGRATION_DATABASE_URL` | Migrations and bootstrap only | `hims_migrator` login |
| `SHADOW_DATABASE_URL` | Development only | Used when writing new migrations |
| `TEST_DATABASE_URL`, `TEST_APP_DATABASE_URL` | Tests only | Both point at a disposable test database |

A new secret can be generated with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Changing `BETTER_AUTH_SECRET` signs everyone out and breaks every enrolled authenticator.

If `MIGRATION_DATABASE_URL` is not set, Prisma falls back to `DATABASE_URL`, and migrations then
fail for lack of rights. If the database requires TLS, add the provider's `sslmode` setting to the
URLs and check that the connection works; this has not been tested.

## Migrations

Migrations are in `prisma/migrations/`. They include hand-written constraints, triggers and grants
that `prisma/schema/` cannot express.

| Command | Use |
| --- | --- |
| `npm run db:migrate` | Apply pending migrations (`prisma migrate deploy`). Safe for hosted databases |
| `npm run db:generate` | Regenerate the Prisma client (also runs on `npm install`) |
| `npm run db:validate` | Check the schema |

- Never edit a migration that has been applied; add a new one.
- Never run `prisma migrate reset` or `prisma db push` against a shared or hosted database.

## Production bootstrap

Run after the first migration, and again after an upgrade that changes roles or modules. It needs an
interactive terminal: either on your own computer with this repository installed (`npm ci`) and
network access to the database, or in a shell on the host.

On your own computer, give it the owner login for this terminal only. Typing it at the prompt keeps
it out of the command history; it is visible on screen.

```powershell
$env:MIGRATION_DATABASE_URL = Read-Host 'Owner database URL'
```

```powershell
npm run db:bootstrap
```

```powershell
Remove-Item Env:MIGRATION_DATABASE_URL
```

What it does:

1. Shows the database name and host, and continues only if you type the database name. **Check the
   host**: without the variable above, it uses the one in your local `.env`.
2. Loads roles, permissions and the module list. Role permissions are reset to what the code
   defines.
3. If there is no active Super Admin, asks for an employee ID, name and password (hidden). The
   first sign-in requires two-step verification.

It loads no hospitals, departments, services, patients or consent wording. The Super Admin creates
hospitals, branches, departments, services, accounts and draft consent wording in the application.

The header's branch selector lists the signed-in user's branches from the database.

## Demo data

`npm run db:demo` fills a **demonstration** database with fictional hospitals, staff, patients,
appointments, visits, merges and emergency access. Run it after the bootstrap, in an interactive
terminal on the host (on Railway: the service's Console). It uses the application's own `DATABASE_URL`.

- It asks for a typed phrase, and refuses a database holding any hospital that is not a demonstration
- Audit, history and visit records cannot be deleted, so that database can never become a real one
- It prints one-time passwords for the main demo staff once. Other demo accounts have passwords nobody knows
- An interrupted run can be repeated; what exists is skipped. A password already printed is not shown again
- Without a terminal (a one-off pre-deploy step), use `npm run db:demo -- --confirm "LOAD FICTIONAL DATA"`.
  It prints no passwords, because its output is kept in logs. Reset the ones you need under Administration
- Today's queue is made for the day it runs. Past visits cover 45 days and bookings 21 days ahead
- The script approves the clinical roles of its own demo staff, and switches its own account off afterwards

## Upgrading to step 2g

For a database already prepared with an earlier version. Take a backup first, then, **before the new
version serves users**:

1. Apply the three step 2g migrations (`20261225000000_phase2g_statuses`,
   `20261225000100_phase2g_appointments`, `20261225000200_phase2g_decisions`):

```powershell
npm run db:migrate
```

2. Load the new `queue` permission, with the owner login set as described under
   [Production bootstrap](#production-bootstrap):

```powershell
npm run db:bootstrap
```

A pre-deploy step runs only the first command. Until the second has been run, nobody can call, hold
or cancel a queue place. This upgrade has been tested on local databases only.

## Upgrading to waves 1 to 3

For a database at the passkeys version (11 migrations). Rehearsed locally on such a copy, not on the hosted one.
The older application keeps working after step 2, so do the steps in this order:

1. Take a backup: [OPERATIONS.md](OPERATIONS.md).
2. On a trusted computer, on this version of the code (`npm ci` first), with the owner login set as under
   [Production bootstrap](#production-bootstrap): `npm run db:migrate` applies three migrations, then
   `npm run db:bootstrap` loads five new roles and their permissions.
3. Deploy this version.
4. Demonstration only: in the host's Console, `npm run db:demo -- --confirm "LOAD FICTIONAL DATA"` adds staff, prices,
   beds, stock and in-patients to the demonstration hospitals. Then `npm run db:demo-password` gives the new
   demonstration staff the shared password. Run it near the database: from far away it is slow.
5. Bed days are added whenever a running bill is opened. For every patient without that, run `npm run worker` as a
   service of its own, with the same `DATABASE_URL`.

The migration address for Prisma and the one for scripts differ in their TLS settings: see [Supabase](#supabase).

## Build and start

```powershell
npm ci
```

```powershell
npm run build
```

```powershell
npm start
```

The build needs no database. `npm start` runs `next start`, which listens on the `PORT` variable
(default 3000).

## Railway

Settings for the application with a Supabase database:

| Setting | Value |
| --- | --- |
| Install | `npm ci` (runs `prisma generate`). Development dependencies are needed: `prisma`, TypeScript and Tailwind are among them |
| Build | `npm run build` |
| Pre-deploy | None. Run migrations from a trusted computer, so Railway never holds the owner password |
| Start | `npm start` |
| Node version | As above |
| First setup | `npm run db:bootstrap`, by a person, in a terminal. Never as a deploy step |
| Database | PostgreSQL 17.12 or 18, with the two logins above created first. A managed database's default login is usually a superuser: do not give it to the application |
| Region | The same as, or close to, the database. Some actions make many database calls inside one transaction |
| `DATABASE_URL` | The `hims_app` login through the Supabase **session pooler** (port 5432), ending `?sslmode=verify-full&sslrootcert=certs/supabase-prod-ca-2021.crt` |
| `BETTER_AUTH_SECRET` | New random value of at least 32 characters, not the local one |
| `BETTER_AUTH_URL` | The public address, exactly |

Points to check on the first deployment:

- `BETTER_AUTH_URL` must match the public address exactly.
- Set the healthcheck path to `/api/health`.
- Failed sign-ins are limited per employee ID and per source address (`X-Real-IP`).
- Do not set `MIGRATION_DATABASE_URL` on Railway.

## Vercel

Not yet confirmed working. Vercel runs the whole application, so it needs the same three application
variables as Railway, not an API address. `BETTER_AUTH_URL` is the Vercel address. If both hosts use one
database, `BETTER_AUTH_SECRET` must be the same on both, or authenticators enrolled on one fail on the other.
Set the function region close to the database. `next.config.ts` includes `certs/` in the functions.

## Supabase

- Turn the **Data API off**. HIMS does not use it, and its tables have no row level security.
- The optional `ensure_rls` event trigger (automatic row level security) makes migrations fail
  with `must be owner of table _prisma_migrations`. It is disabled on the hosted project.
- `certs/supabase-prod-ca-2021.crt` is Supabase's public root certificate, not a secret. It
  expires on 2031-04-26.
- For the Prisma command line use `?sslmode=require&sslaccept=strict&sslcert=<full path>`; the
  application and scripts use the `verify-full` form above.

## Before any real patient data

The role matrix has not been reviewed, consent wording is placeholder, logos are fictional, Phase 2f
has not been fully checked by hand, and backups and security have not been signed off. See [PROGRESS.md](PROGRESS.md) and [SECURITY_AUDIT.md](SECURITY_AUDIT.md).

## A shared password for demonstration staff

`npm run db:demo-password`, with `DATABASE_URL` set to the demonstration database, asks twice for
one password (hidden) and gives it to every active `DEMO1-`, `DEMO2-` and `DEMO3-` account, with no
change at first sign-in. No other account is touched, each reset is audited, and a database holding
any other hospital is refused. Anyone who learns the password can use all those accounts.

## Demonstration services and routing

`npm run db:demo-routing`, with `DATABASE_URL` set to the demonstration database, adds any missing
demonstration service, the department that performs it at each demonstration branch, and the theatre
booking rule. What a branch already has is left as it is, and a database holding any other hospital
is refused.
