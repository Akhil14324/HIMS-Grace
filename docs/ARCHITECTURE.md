# Architecture

## Shape

One Next.js application, one PostgreSQL database, split into modules with explicit
boundaries (modular monolith).

```
src/
  app/                 Routes and layouts only (thin)
    (app)/             Shell: sidebar + header
      dashboard/
      [section]/       Placeholder for sections without their own folder
  components/
    ui/                shadcn/ui primitives
    layout/            Sidebar, header, search, branch selector, menus
    shared/            Reusable app components
  config/              Navigation
  modules/             Business modules (UI, service, types, data per module)
    registry.ts        45 modules and the platform capabilities
  platform/            Cross-cutting contracts (types only)
  server/              Server-only infrastructure: env, database client
  lib/  hooks/         Small shared utilities
prisma/schema/         Data model, one file per area
```

## Layering

`app` → `modules/*/service` → repository (to be added) → `server/db`.

- UI never queries the database directly.
- Business rules live in services, not in components or route files.
- A module calls another module's service, or publishes a domain event. It does not
  read another module's tables.

To give a section real pages, create `src/app/(app)/<slug>/page.tsx`; a static folder
takes precedence over `[section]`. Also remove that slug from `generateStaticParams`.

## Data model (draft, not migrated)

`Hospital → Branch → Department`, `Patient → Visit → Encounter`, `AuditLog`.

| ID | Meaning |
| --- | --- |
| UHID (`Patient.uhid`) | Permanent Patient ID, never reused |
| Visit number | One visit or admission episode |
| Encounter number | One department interaction within a visit |

Number formats and generation are undecided. Primary keys are UUIDs; the human-readable
numbers are separate unique columns.

## Phase 2 architecture (approved, not yet implemented)

Full detail: [PHASE_2_PLAN.md](PHASE_2_PLAN.md) and [PHASE_2_DATA_MODEL.md](PHASE_2_DATA_MODEL.md).
Where they differ from the draft model above, the Phase 2 documents apply.

- PostgreSQL with version-controlled Prisma migrations; separate databases per environment.
- Better Auth with database sessions; one server-side guard for permission and scope.
- Modules, departments and services are separate; routing is configuration.
- Work items drive cross-department routing, with append-only history and an outbox.
- Patient merge links records instead of moving them.
- One service request can create several work items; emergency access is read-only and reviewed.

The contracts in `src/platform` will change to match (more actions, work item statuses,
audit outcome).

## Integration points (none implemented)

| Capability | Where it plugs in | Note |
| --- | --- | --- |
| Smart Department Routing | `platform/routing.ts` `DepartmentRouter` | Rules stored as data, per branch |
| Department work queues | `platform/routing.ts` `WorkItem` | Surfaces in My Work and Departments |
| 100 configurable departments | `Department` table | Rows, not code |
| RBAC | `platform/access-control.ts` | Must be checked in services and server actions, not only in UI |
| Audit logs | `platform/audit.ts`, `AuditLog` table | Append-only; record in the same transaction as the change |
| Centralised patient record | `Patient`, `Visit`, `Encounter` | Modules reference these IDs; no copies of demographics |
| Cross-department communication | `platform/events.ts` | In-process first; outbox table if delivery must be durable |
| Branch scoping | `branchId` on records | Must come from the authenticated user's grants |

## Security position

- Sign-in is required ([AUTHENTICATION.md](AUTHENTICATION.md)), and patient records are
  limited by role ([AUTHORIZATION.md](AUTHORIZATION.md)), but the role matrix is unreviewed and no
  security review has been done. Do not expose this app to a network with real data.
- The `hims_branch` cookie is a display preference and can be edited by anyone. It must
  never be used to authorise access.
- Basic response headers are set in `next.config.ts`. A Content Security Policy is pending.
- The dev server listens on all interfaces by default; use `npm run dev -- -H 127.0.0.1`
  on shared networks.

## Decisions

| Decision | Reason |
| --- | --- |
| One organisation per installation, patients shared across branches | Agreed 2026-12-24 |
| Better Auth with employee-ID sign-in (not yet installed) | Agreed 2026-12-24 |
| India, DPDP Act 2023 as the privacy baseline | Agreed 2026-12-24 |
| Prisma 7.10, not 8.0 | Prisma 8 is a new major and `@prisma/client` `latest` was still 7.x at setup |
| Cache Components off | Clinical screens are per-user, request-time data; revisit later |
| Placeholder route instead of 19 copies | Less duplication until a module starts |
| Lazy database client and env check | App runs and builds without a database |
