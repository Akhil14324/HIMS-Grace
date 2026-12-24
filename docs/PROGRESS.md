# Progress

## Phase 1 — Foundation (2026-12-24)

Done:
- Next.js 16, TypeScript, Tailwind 4, shadcn/ui, Prisma 7 set up
- App shell: collapsible sidebar (20 items), patient search, branch selector,
  notifications, user menu, responsive layout
- Dashboard with fictional data; placeholder pages for the other 19 sections
- Draft Prisma schema (validated, never migrated) and platform contracts
- Documentation; local Git repository

Not done / limitations:
- No authentication, authorisation or audit logging
- The application does not read the database yet; every screen shows in-memory demo data
- Module list follows the original handoff; no module is built beyond the demo dashboard

Next: Phase 2. Full plan in PHASE_2_PLAN.md and PHASE_2_DATA_MODEL.md (2026-12-24),
approved. D1-D4 agreed; D10 and D13 settled; other decisions open. Only step 2a is built.

Dependency advisories: resolved on 2026-12-24 with `package.json` overrides (SECURITY_AUDIT.md).

Module list checked against `HIMS_ChatGPT_Handoff.md` (HANDOFF_COMPARISON.md): 27 covered,
2 partial, 16 missing. The handoff's 45 are now adopted in `src/modules/registry.ts` with stable
codes, plus 9 platform capabilities. The plan was revised for routing, locations, emergency
access, allergies and insurance, ID format and appointment screens. Plan approved 2026-12-24.

## Phase 2, step 2a — Tests (done 2026-12-24)

- Vitest unit tests (`tests/unit`): module registry, navigation, dashboard service, demo data
- Playwright browser tests (`tests/e2e`): dashboard, all 20 sections, sidebar at three widths,
  search, branch switch, menus. Uses the installed Edge; runs a production build on port 3100
- `npm run check` now includes the unit tests; browser tests run with `npm run test:e2e`

## Phase 2, step 2b — Database (done 2026-12-24)

- Local PostgreSQL 18.7: `hims_dev`, `hims_test`, `hims_shadow`; logins `hims_migrator`, `hims_app`
- Schema (44 tables), two migrations, fictional seed (45 modules, 100 departments per branch)
- `npm run test:db`: 22 tests; details and record counts in PHASE_2B_SETUP.md
- The application still reads demo data; no page uses the database
- D6 and D1 assumed; D9 (team compatibility) unconfirmed

Next: review. Step 2c (authentication) needs approval.
