# HIMS — Hospital Information Management System

Phases 1 and 2a–2f are built. **Phase 2f (patient registration) is implemented and passes the automated
tests, but its full manual verification is still pending.** Phase 2g (appointments, queues, visits,
encounters) is implemented and manually verified, with
[known defects](docs/PHASE_2G_VERIFICATION.md) still open.

**This is not ready for real use**: the role matrix is unreviewed, many screens are placeholders, and
every figure and patient is fictional. Do not enter real patient information.

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS 4 · shadcn/ui ·
Prisma 7 · PostgreSQL 18 · Better Auth · modular monolith

## Local setup

Requires Node.js 22.18+, 24.11+ or 26+, npm and PostgreSQL 18. The setup script is for Windows
(PowerShell); on other systems create the logins and databases as in
[backend setup](docs/BACKEND_SETUP.md) and copy `.env.example` to `.env`.

```powershell
npm install
```

Create the database logins, databases and `.env` (asks for the PostgreSQL `postgres` password in
your terminal; it is not stored):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-local-db.ps1
```

Restart the PostgreSQL service, then:

```powershell
npm run db:migrate
```

```powershell
npm run db:seed
```

```powershell
npm run auth:env
```

```powershell
npm run auth:create-admin
```

```powershell
npm run dev
```

Open http://localhost:3000 and sign in. Further accounts are created under Administration
([rules](docs/AUTHORIZATION.md)). The Super Admin has no patient access by design: register patients
with a Receptionist account.

For the database and browser tests, the test database also needs the migrations (run
`npm run db:migrate` once with `MIGRATION_DATABASE_URL` set to the value of `TEST_DATABASE_URL`).

## Deployment

See [backend setup and deployment](docs/BACKEND_SETUP.md): PostgreSQL logins, migrations,
environment variables, build commands and Railway requirements. After migrating a hosted database,
`npm run db:bootstrap` loads roles and modules and creates the first Super Admin. Nothing has been
deployed.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm run lint` | ESLint |
| `npm run typecheck` | Route type generation and `tsc` |
| `npm run check` | Lint, typecheck, unit tests and build |
| `npm test` | Unit tests |
| `npm run test:db` | Database tests (needs local PostgreSQL) |
| `npm run db:migrate`, `npm run db:seed` | Apply migrations; load fictional data |
| `npm run test:e2e` | Browser tests (needs local PostgreSQL; installed Edge; port 3100) |
| `npm run auth:env`, `npm run auth:create-admin` | Add sign-in settings; create the first administrator |
| `npm run db:bootstrap` | Roles, modules and first Super Admin, without demo data (hosted setup) |
| `npm run db:demo` | Large fictional data set for a demonstration database ([details](docs/BACKEND_SETUP.md#demo-data)) |
| `npm run db:validate` | Validate the Prisma schema |
| `npm run db:generate` | Regenerate the Prisma client (also runs on install) |

## What works, and what does not

| Working | Demo data only | Placeholder or not built |
| --- | --- | --- |
| Sign-in, sessions, two-step verification | Notifications | Appointments, OPD, IPD, laboratory, pharmacy, billing and other section pages |
| Roles, permissions, audit, emergency access | | Consent wording and hospital logos |
| Organisation, department and user administration | | Deployment |
| Header branch selector (your own branches) | | Dashboard figures and activity |
| Patient registration, search, records, merge, consent, printing (manual check pending) | | |

## Documentation

- [Backend setup and deployment](docs/BACKEND_SETUP.md)
- [Phase 2f manual checks](docs/PHASE_2F_VERIFICATION.md)
- [Phase 2g features, decisions and manual checks](docs/PHASE_2G_VERIFICATION.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap](docs/DEVELOPMENT_ROADMAP.md)
- [Authentication](docs/AUTHENTICATION.md)
- [Permissions and emergency access](docs/AUTHORIZATION.md)
- [Security audit](docs/SECURITY_AUDIT.md)
- [Step 2b setup](docs/PHASE_2B_SETUP.md)
- [Department catalogue](docs/DEPARTMENT_CATALOGUE.md)
- [Phase 2 plan](docs/PHASE_2_PLAN.md) and [data model](docs/PHASE_2_DATA_MODEL.md) (approved)
- [Module registry](docs/MODULE_REGISTRY.md)
- [Progress](docs/PROGRESS.md)
- [CLAUDE.md](CLAUDE.md): working rules for AI sessions
