# HIMS — Hospital Information Management System

Phase 1 (project foundation). **This is not ready for real use**: there is no
authentication, the screens do not read the database yet, and every figure and patient is fictional.
Do not enter real patient information.

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS 4 · shadcn/ui ·
Prisma 7 · PostgreSQL 18 (local) · modular monolith

## Getting started

Requires Node.js 22.18+, 24.11+ or 26+, and npm.

```powershell
npm install
```

```powershell
npm run dev
```

Open http://localhost:3000. No `.env` file or database is needed in Phase 1.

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
| `npm run test:e2e` | Browser tests (uses installed Microsoft Edge; port 3100) |
| `npm run db:validate` | Validate the Prisma schema |
| `npm run db:generate` | Regenerate the Prisma client (also runs on install) |

## What works, and what does not

| Working | Demo data only | Placeholder |
| --- | --- | --- |
| Navigation, collapsible and responsive sidebar | Dashboard figures and activity | All 19 other section pages |
| Ctrl+K search over 6 demo patients | Hospital/branch list | Quick actions (link to placeholders) |
| Branch switch (changes demo figures) | Notifications | User profile (no sign-in) |

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap](docs/DEVELOPMENT_ROADMAP.md)
- [Security audit](docs/SECURITY_AUDIT.md)
- [Step 2b setup](docs/PHASE_2B_SETUP.md)
- [Department catalogue](docs/DEPARTMENT_CATALOGUE.md)
- [Phase 2 plan](docs/PHASE_2_PLAN.md) and [data model](docs/PHASE_2_DATA_MODEL.md) (approved)
- [Module registry](docs/MODULE_REGISTRY.md)
- [Progress](docs/PROGRESS.md)
- [CLAUDE.md](CLAUDE.md): working rules for AI sessions
