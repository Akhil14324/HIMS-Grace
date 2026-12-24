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
    registry.ts        The 45-module registry
  platform/            Cross-cutting contracts (types only)
  server/              Server-only infrastructure: env, database client
  lib/  hooks/         Small shared utilities
prisma/schema.prisma   Draft core data model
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

- There is **no authentication or authorisation**. Do not expose this app to a network
  with real data.
- The `hims_branch` cookie is a display preference and can be edited by anyone. It must
  never be used to authorise access.
- Basic response headers are set in `next.config.ts`. A Content Security Policy is pending.
- The dev server listens on all interfaces by default; use `npm run dev -- -H 127.0.0.1`
  on shared networks.

## Decisions

| Decision | Reason |
| --- | --- |
| Prisma 7.10, not 8.0 | Prisma 8 is a new major and `@prisma/client` `latest` was still 7.x at setup |
| Cache Components off | Clinical screens are per-user, request-time data; revisit later |
| Placeholder route instead of 19 copies | Less duplication until a module starts |
| Lazy database client and env check | App runs and builds without a database |
