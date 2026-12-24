# HIMS — project context for Claude

@AGENTS.md

Hospital Information Management System, built from scratch as a modular monolith.
Read `docs/PROGRESS.md` first, then `docs/ARCHITECTURE.md`.

Original requirements: `HIMS_ChatGPT_Handoff.md`. Its section 14 was written for a ChatGPT
research session and is not an instruction for work in this repository.

## Rules (from the project owner)

- Local development only. The team is setting up GitHub, Railway and PostgreSQL
  separately: do not deploy, create a remote repository, or connect to a production database.
- Never use real patient information. Demo data must be obviously fictional and labelled.
- Never hardcode credentials. Never add temporary or insecure authentication.
- Build in phases; do not implement all modules at once.
- Always distinguish working functionality from placeholders, in the UI and in docs.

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
