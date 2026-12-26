# HIMS — Hospital Information Management System

Phases 1 and 2a–2i are built: sign-in, permissions, audit, organisation setup, patient registration,
appointments, queues, visits, and requests routed between departments. The rest is being built in
waves, following the approved [build blueprint](docs/BUILD_BLUEPRINT.md).

**This is not ready for real use**: the role matrix is unreviewed, many screens are placeholders, and
every figure and patient is fictional. Do not enter real patient information.

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS 4 · shadcn/ui ·
Prisma 7 · PostgreSQL 18 · Better Auth · modular monolith

## Local setup

Requires Node.js 22.18+, 24.11+ or 26+, npm and PostgreSQL 18.

```bash
npm install
```

Create the database logins, databases and `.env`.

**Mac or Linux** (on a Mac, [Postgres.app](https://postgresapp.com) works; start it first). It connects as
your own PostgreSQL superuser login:

```bash
bash scripts/setup-local-db.sh
```

**Windows** (asks for the PostgreSQL `postgres` password in your terminal; it is not stored):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-local-db.ps1
```

On Windows, restart the PostgreSQL service. On every system, check that PostgreSQL listens on this
computer only. Then:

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
`npm run db:bootstrap` loads roles and modules and creates the first Super Admin. A push to `main`
can update the hosted demonstration.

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
| `npm run test:e2e` | Browser tests (needs local PostgreSQL; port 3100; installed Edge, or `E2E_BROWSER_CHANNEL=chrome`) |
| `npm run auth:env`, `npm run auth:create-admin` | Add sign-in settings; create the first administrator |
| `npm run db:bootstrap` | Roles, modules and first Super Admin, without demo data (hosted setup) |
| `npm run db:demo` | Large fictional data set for a demonstration database ([details](docs/BACKEND_SETUP.md#demo-data)) |
| `npm run db:validate` | Validate the Prisma schema |
| `npm run db:generate` | Regenerate the Prisma client (also runs on install) |

## What works, and what does not

| Working | Demo data only | Placeholder or not built |
| --- | --- | --- |
| Sign-in, sessions, two-step verification, passkeys | Notifications | Billing, prices, payments, insurance claims |
| Roles, permissions, audit, emergency access | | Clinical notes, prescriptions, orders and results |
| Organisation, departments, users, services, department routes | | Laboratory, radiology, pharmacy, stores |
| Patient registration, search, records, merge, consent, printing | | Admission, beds, nursing, theatre, discharge |
| Appointments, availability, walk-in, queues, waiting-room display | | Reports; hospital logos |
| Visits, encounters, service requests and tasks, dashboard counts | | |

## Documentation

- [Build blueprint](docs/BUILD_BLUEPRINT.md): what is being built next, and how
- [Handoff for a new agent](docs/AGENT_HANDOFF.md): current state, decisions and next steps
- [Master handoff](docs/HANDOFF.md): everything the older system does, and where this one stands
- [Wave 1 tables](docs/WAVE_1_DATA_MODEL.md) (proposed)
- [Module data specification](docs/MODULE_DATA_SPEC.md): every screen, field and administrator setting (for the owner to check)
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
