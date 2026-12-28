# Progress

## The Super Admin reaches everything (2026-12-28; on a branch, not deployed)

Decided by the owner; it replaces the rule of 2026-12-24 that a Super Admin opens no patients or bills. The role has every
permission in every hospital and counts as a member of every open department (`everyDepartment` in `access/service.ts`).
`tests/db/journey.test.ts` runs the whole hospital stay a second time with Super Admins alone. Kept on purpose: the audit log
cannot be changed, nobody approves their own request, and another doctor's encounter is taken over first.
Someone who works in several branches now registers in the one the header shows. The role changed, so a hosted copy needs
`db:bootstrap` (or its SQL).

**Before real use:** a Super Admin can now write prescriptions and sign reports in their own name without being a doctor.
The hospital has to decide who may hold this role.

## A Super Admin opens staff logins (2026-12-28; on a branch, not deployed)

Administration, Users and roles, "Open login": the staff member's login opens in a new tab without a password, with exactly
their permissions, while the Super Admin stays signed in. Several can be open at once. How it works and what it refuses:
`docs/AUTHENTICATION.md`. Tests: `tests/db/open-login.test.ts`, `tests/e2e/demo-login.spec.ts`. Migration
`20261231000000_open_staff_login`.

**Before real use:** the hospital decides whether to keep it (setting "A Super Admin may open staff logins without a password").
One person can then act for two, so rules that need a second person rest on the audit log.

## Five more modules (2026-12-28; live on the demo)

Asked for by the owner, who left four questions open. Built with the starting answers given then: blood is stored, not
collected; no payroll; a file for the accountant instead of full accounting. `tests/db/operations.test.ts` covers them.

| Module | Works | Not built |
| --- | --- | --- |
| Blood (`/laboratory/blood`) | Stock by group and expiry, request by a doctor, patient's group, cross-match, issue with charge and slip, consent, two-person check, reactions, bags coming back | Donors, donation camps, splitting bags, the national stock portal |
| Staff (`/operations/staff`, `/my-work/shifts`) | Records with or without a login, shifts, roster with rest and leave rules, attendance, leave, training and registration renewals | Payroll, recruitment, appraisal, fingerprint machines |
| Quality (`/operations/quality`) | Infections with isolation shown on the admission, health authority report, antibiotics to review, staff exposure, audits with actions | Infection rates for each device day |
| Accounts (`/billing/suppliers`, `/billing/expenses`) | What is owed, from goods received by itself; expenses; payments that a second person approves; day book whose two sides agree | Ledgers, balance sheet, tax deducted at source, a direct link to Tally (the file was not tried there) |
| Feedback (`/patients/feedback`) | Complaints with a time limit, somebody responsible and a history; ratings; reports | A form patients fill in themselves, messages to them |

New roles: Quality Officer, HR Executive, Accountant. Thirteen reports. Migration `20261230000000_operations_modules`; the
roles changed, so a hosted copy also needs `db:bootstrap` (or its SQL).

**Before real use:** a senior doctor checks the blood group rules (`src/modules/blood/policy.ts`), the 30 minutes for a bag to
come back and the 72 hours of a cross-match. The hospital confirms the rest and leave rules and the new roles.

## Gaps found by walking one patient through (2026-12-27; on the hosted demonstration since 2026-12-28)

A kidney stone was only the example: each of these concerns every specialty. `tests/db/real-life.test.ts` covers them.

| Works | Changed by the hospital |
| --- | --- |
| Administrators add and change surgeries (`/administration/surgeries`); before, only the two demonstration ones could be booked | Super Admin, like all services |
| Left, right, both or not applicable for each surgery, on the booking, consent, lists and prints. Correcting it needs a new consent, and is refused after the first checklist | |
| A "yes" to a scan safety question needs a reason and a named doctor. Earlier warnings and implants are shown before the next scan is ordered and done | Whether a doctor is needed |
| Implants, with batch and serial number, on the discharge summary | |
| A patient may go home once the sample is taken or the scan done; the summary names the reports to come | Allowed or not |
| Day to come back on the summary, found by Reception among the check-ups to book. Free check-ups counted from the discharge | Days (7) and visits (1) |
| More money asked of an insurer during a stay, and the answer | |
| Papers a patient brings, as PDF, JPEG or PNG up to 2.5 MB. Doctors, nurses and pharmacists open them; the front desk sees what it added; laboratory and radiology do not | |

Limits: the technician writes which doctor approved a scan, the doctor does not sign in to do it; a warning before
ordering comes from earlier scans and theatre notes here, not from typed conditions; no text messages (needs a paid service).
Two migrations: `20261229000000_document_kind`, `20261229000100_real_life_gaps`. No role changes.

## Waves 1 to 3 — every department of the core plan (2026-12-27; on the hosted demonstration)

The owner approved the Wave 1 tables with the changes listed in [MODULE_DATA_SPEC.md](MODULE_DATA_SPEC.md) and
asked for every module to be built, joined and tested.

| Part | Works |
| --- | --- |
| Counter, billing, insurance | New visit with payment, dues, concessions, refunds and cancellations by approval, cash counters, packages, claims, prints |
| Doctor's screen | Day list, vitals, note with autosave, diagnosis codes, orders, prescribing with warnings, referrals, corrections |
| Admission, beds, emergency, intensive care | Bed board, admission, transfers, running bill, bed days, triage, medico-legal form |
| Laboratory and radiology | Samples and labels, results with ranges, critical values, signing, corrections, scans, Form F |
| Stores and pharmacy | Orders, receipts, issues, counts, recalls, sales, ward requests, returns, registers |
| Nursing and discharge | Medicine chart, assessments, fluids, handover, incidents, summary, final bill, same-day undo |
| Operation theatre | Booking, consents, safety checklists, anaesthesia record, items, note, charges |
| Administration | Settings, prices, fees, payers, packages, limits, beds, tests, templates, people, role permissions, audit log, file loading |
| Registration | Payer from the list, contacts, record status, bills tab, faster search |
| Reports and dashboard | 40 reports with print and file, each limited to the role; today's figures for each role |
| Live updates | Screens refresh through `/api/live`; `npm run worker` adds bed days |

`npm run db:demo` now also fills these departments with fictional work.

`tests/db/journey.test.ts` takes one fictional patient through all of them; bills, stock, beds and cash agree.

Added after the first joining: medicines of one family share an allergy warning (penicillin and amoxicillin);
an admission made by mistake can be cancelled; what an insurer refuses can be moved to the patient; a hospital
logo, doctors' signatures and scan pictures (JPEG or PNG); Form F wording under Settings; the bell shows real work.

Measured on one 4-core machine with the demonstration data: 150 people opening pages got them in 0.06 s in the
middle and 0.2 s for 95 of 100, without errors. The journey test also passes with 27 ms added to every database call.
Not measured: 150 people saving at once, or several years of clinical data.

**Before real use** (none of these is optional):
- Every rule and price is a starting value. No hospital has confirmed them
- A senior doctor checks the allergy families and supplies the medicine-clash list, which holds samples only
- Form F's indications and declarations are not checked against the official form
- The role permissions, more of them now, are unreviewed

**Not built:** pictures straight from scan machines (DICOM); bill-number settings; a second nurse confirming by
their own sign-in; selling in packs. Of the 45 listed modules, those marked `planned` in
[MODULE_REGISTRY.md](MODULE_REGISTRY.md) (blood bank, dialysis, staff, housekeeping, kitchen, ambulance and others)
have no screens; the older system has none of them either.

**Deployed to the hosted demonstration on 2026-12-27.** Steps, rehearsed on a copy built from `main` with its demonstration data:
[BACKEND_SETUP.md](BACKEND_SETUP.md#upgrading-to-waves-1-to-3).

## Wave 0 — Preparing for the parallel build (2026-12-27, local; not yet checked by hand)

The owner approved [BUILD_BLUEPRINT.md](BUILD_BLUEPRINT.md), which now sets the order of work.

Working:
- Administration, Department routes: an administrator adds a service's steps for one branch, sees which
  department performs each, and switches a route off. A route in use is replaced, not edited
- More tests for the duplicate-allergy check from step 2i, including merged records
- `scripts/setup-local-db.sh` sets up a Mac or Linux computer
- The schema is split into `prisma/schema/`, one file per area. No table changed and there is no migration

Not built: teams and required documents on the routing screen. Existing duplicate allergies are not
cleaned up; mark the extra one as entered in error.

Next: [WAVE_1_DATA_MODEL.md](WAVE_1_DATA_MODEL.md) is **proposed** and needs the owner's check.

Checked on a Mac on 2026-12-27, on this code combined with step 2i: lint, types, build, 90 unit tests,
160 database tests and 55 browser tests pass. Not checked: the hosted site after this push.

A new agent starts with [AGENT_HANDOFF.md](AGENT_HANDOFF.md).

[MODULE_DATA_SPEC.md](MODULE_DATA_SPEC.md) (2026-12-26, documentation only): every module
is written and waits for the owner's check. Open questions have starting values from NABH's hospital software tests and 6th
edition standard, other products and web extracts, all changeable by an administrator. No hospital has confirmed them. Its
measurements show that patient search reads the whole patient table; not fixed.

## Phase 2, step 2i — Hardening and release readiness (2026-12-26; deployed to Railway)

- A limit on failed sign-ins per source address, and source addresses in the audit log
- `Content-Security-Policy`, `Strict-Transport-Security` and `GET /api/health`
- A GitHub workflow running all checks on every push and pull request
- Backup and restore-rehearsal scripts and checklists ([OPERATIONS.md](OPERATIONS.md)), rehearsed on
  the local database
- Hospital Admin and Super Admin roles wait for a second administrator, like clinical roles.
  `npm run auth:approve-admin` covers an installation with nobody to approve. Roles already held are
  unchanged
- An account with no current role is changed only by the hospital it belonged to or was created from,
  else by a Super Admin; the Super Admin gives the first role to accounts it creates
- The same active allergy cannot be recorded twice; the demo loader drops its own role when it
  finishes; a test fails if a server action has no guard
- No database migration and no role or permission change

### Checked after deploying (commit `adf34a4`)

- The hosted schema matched a fresh build of the migrations; no migration was needed
- Railway deployed, and the first GitHub run passed, including database and browser tests
- `/api/health` answers, the security headers are present, and a signed-out visit goes to sign-in
- An administrator signed in; the audit log recorded the real source address, and a made-up
  `X-Real-IP` header was overwritten. That test left one failed sign-in for `NOSUCH-SPOOFTEST`
- Not checked on live: reaching the 30-failure limit, and the approval of an administrator role

Still to do by the owner: set Railway's healthcheck path to `/api/health` and turn on "Wait for CI"

## Password-only sign-in for demonstration copies (2026-12-26)

Working: `HIMS_SECOND_FACTOR=off-demo-only` turns two-step verification off and shows a notice;
without it, it is enforced as before. No migration and no permission change. **Remove it before any
real use.** A browser test signs in as every active role with the setting on.

## Switching to a passkey, and recovery (2026-12-26)

Working: an authenticator account can switch to a passkey from the profile menu; administrators can
reset another account's two-step verification; `npm run auth:reset-second-step` recovers a locked-out
Super Admin. No migration and no permission change. Not yet tried by hand on the live site.

## Phase 1 — Foundation (2026-12-24)

Done:
- Next.js 16, TypeScript, Tailwind 4, shadcn/ui, Prisma 7 set up
- App shell: collapsible sidebar (20 items), patient search, branch selector,
  notifications, user menu, responsive layout
- Dashboard with fictional data; placeholder pages for the other 19 sections
- Draft Prisma schema (validated, never migrated) and platform contracts
- Documentation; local Git repository

Not done / limitations:
- No authentication, authorisation or audit logging at the time (sign-in and its audit came in 2c)
- No page read the database; every screen showed in-memory demo data
- Module list follows the original handoff; no module is built beyond the demo dashboard

Next: Phase 2. Full plan in PHASE_2_PLAN.md and PHASE_2_DATA_MODEL.md (2026-12-24),
approved. D1-D4 agreed; D10 and D13 settled; other decisions open. Steps 2a-2c are done.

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

## Phase 2, step 2c — Authentication (done 2026-12-24)

- Sign-in, sessions, password change, two-step verification, lockout, first-administrator script
- Every page needs a signed-in user. No permissions yet (step 2d); see AUTHENTICATION.md
- Fixed: Prisma stored timestamps 5½ hours early on an India-time server
- Browser tests now need the local database (`hims_test`)
- The first administrator has to be created by a person: `npm run auth:create-admin`
- Verified by hand on 2026-12-24: the administrator was created in a real terminal, signed in,
  set up two-step verification, signed out and signed in again with a code. The idle limit, lockout
  and backup codes are covered by browser tests and the 12-hour limit by a unit test, not by hand
- Checks: 24 unit, 23 database and 18 browser tests; lint, type check, build, `npm audit` clean

## Phase 2, step 2d — Permissions (done 2026-12-24)

- Permission guard, patient, visit, encounter and task repositories that filter by scope, audit
  of access and refusals, emergency access with a review screen; see AUTHORIZATION.md
- The hospital has **not** yet confirmed the role matrix (D5); D15 and D17 assumed
- Verified and hardened the same day (PHASE_2D_VERIFICATION.md): 25 unit, 71 database and 21
  browser tests; lint, type check, build, `npm audit` clean
- Matrix and five tightened defaults approved by the project owner; management confirmation pending
- Not checked by hand: `hims_dev` has no doctor or Hospital Admin until step 2e
- Committed locally

## Phase 2, step 2e — Administration screens (done 2026-12-24)

- Manual verification confirmed by the project owner; committed locally

- Working: create accounts, give and remove roles, approve clinical roles, reset passwords,
  deactivate; hospitals, branches, locations, departments, teams; department modules and services
- Added: second approver for clinical roles, required two-step verification for clinicians,
  Clinical Reviewer role for emergency access
- Verification added Module Master, renaming, team switch-off, search and filters, and stopped the
  seed overwriting edits (PHASE_2E_VERIFICATION.md): 34 unit, 88 database and 26 browser tests
- Added a page for each branch and connected the Departments section to Department Master
- Not built: authenticator reset, audit log screen, routing rules; the Settings
  sidebar section is still a placeholder
- The Clinical Reviewer role was added after the matrix approval and needs the owner's confirmation
- Not checked by hand with a real account

## Phase 2, step 2f — Patient registration (implemented 2026-12-24, checked by hand 2026-12-26)

- D7 option B and D11 option B approved by the project owner
- Working: search, registration with duplicate warnings, temporary records, corrections with
  history, guardians and contacts, allergies and history, insurance, merge with second-person
  approval and reversal
- Then added: consent and privacy records with configurable, approved wording; printed ID card and
  acknowledgement; change history; later identifiers; live header search; Register patient button
- Two migrations (consent). 45 unit, 106 database and 28 browser tests
- Manual check found the Super Admin being shown "Not implemented"; it now says the role has no
  access. Added the directory with filters and pages; searches no longer appear in the address
- 45 unit, 107 database and 32 browser tests (rerun before the push; lint, typecheck, build pass; audit clean)
- A role without access now sees "Access denied" rather than "Page not found" on patient screens
- Checked on the dev server by role with two temporary accounts, since deactivated; this left two
  fictional "Verify" patients in the development database
- Placeholders: consent wording and hospital logos
- Checked by hand on 2026-12-26; printed acknowledgement by browser test (PHASE_2F_VERIFICATION.md)

## Pushed to GitHub (2026-12-24)

- Phase 2f was committed and pushed at the owner's request before the manual check was complete
- Added [BACKEND_SETUP.md](BACKEND_SETUP.md) for the team that will host it. Nothing is deployed
- Fixed: a fresh clone without `.env` failed to build. A clone from GitHub now passes `npm run check`

Next: finish the 2f manual check. Step 2g (appointments, queue, visits and encounters) has not started.

## Production bootstrap (built and committed 2026-12-24)

- `npm run db:bootstrap`: roles, permissions, modules and the first Super Admin, no demo data;
  the database name must be typed to confirm. The demo seed and local scripts stay local-only
- Tried on an empty local database: migrate, bootstrap twice, then sign in through the built app,
  which asked for two-step verification. The hidden-password typing was not tried in a real terminal
- 48 unit, 109 database and 32 browser tests; lint, typecheck, build pass; audit clean
- Not tried against any hosted database

## Real hospitals in the header (built and committed 2026-12-24)

- The branch selector lists open branches where the user's roles apply, from the database; with
  none it says "No branch yet". The choice is a display preference and grants nothing
- Dashboard demo figures and activity removed: every branch shows "Not available"
- Notifications are still demo items
- 48 unit, 110 database and 32 browser tests; lint, typecheck, build pass; audit clean

## Phase 2, step 2g — Appointments, queues, visits, encounters (2026-12-25)

**Implemented; automated checks passed; manually verified (project owner, 2026-12-25) with known
defects.** Known defects are listed in
PHASE_2G_VERIFICATION.md.

- Appointments with availability, leave, conflict refusal, history; day, week and table views
- Walk-in and check-in that cannot duplicate a visit or token; department queues and a
  tokens-only display; visit and encounter lifecycle; patient tabs, My Work, OPD, dashboard figures
- Decisions G1-G6 approved (owner, 2026-12-25). Built: `queue` permission so reception can move and
  cancel waiting places with a reason (G2); booked doctor sees name and ID (G5); encounter take-over
  with a reason (G6). Checked by hand by the owner the same day
- Checks: 66 unit, 127 database, 33 browser tests; lint, type check, build, `npm audit` clean
- Three migrations to apply to any hosted database before it runs this version
- Not built: clinical notes, prescriptions, orders, billing, referrals, admissions
- Appointments calendar: the shown period is now a clear heading marked "today"; Previous and Next
  move by the whole period (table view: 31 days). Covered by the browser journey test
- Fixed after verification: second same-day check-in, the registration link, queue buttons off screen.
  Still open: nothing closes earlier days' unfinished places, visits and appointments

## Hosted setup (2026-12-25, in progress)

- Supabase PostgreSQL 17.12: nine migrations applied from the owner's computer; 51 tables owned by
  `hims_migrator`, no rights for the Supabase API roles (checked by the owner in the SQL editor)
- Production bootstrap run by the owner: roles, permissions, modules and the first Super Admin
- Fixed: the role synchronisation timed out against a distant database (one statement per row); it
  now writes in batches in one transaction. 128 database tests
- Added Supabase's public root certificate in `certs/`; settings in BACKEND_SETUP.md
- Not done: Railway variables and region, redeploy, sign-in and MFA test on the hosted site

## CLAUDE.md expanded (2026-12-26)

- Added commands, the request flow and data rules that span files; the owner's rules are unchanged
- Documentation only. `npm run check` passes (66 unit tests); database and browser tests not run

## Vercel support (2026-12-26)

- The error page on Vercel matches missing `BETTER_AUTH_*` variables (reproduced locally); settings in BACKEND_SETUP.md
- `next.config.ts` now ships `certs/` with every function, so the database certificate can be read there
- `/sign-in` on Railway answers. Signing in on either host, and the hosted database connection, are untested

## Demo data for hosted demonstrations (2026-12-26)

- The project owner signed in on Railway: database, sign-in and two-step verification work there
- Added `npm run db:demo` (BACKEND_SETUP.md, "Demo data"), at the owner's request. The local-only seed keeps its check
- Tried locally: about 200 patients, 2,400 appointments, 1,570 visits; repeated safely; refuses other hospitals.
  Reception, doctor, administrator and reviewer screens opened with data locally
- Loaded into the hosted database on 2026-12-26 by a one-off Railway pre-deploy step, since removed: 204 patients,
  2,400 appointments, 1,567 visits. That database is a demonstration from now on, never a real one
- The hosted application connects as `hims_app` (shown in its start-up log)

## Earlier days (2026-12-26, local; checked by hand the same day)

- Hosted deployment is on hold at the owner's request
- Added a screen where staff close earlier days' unfinished appointments, queue places, encounters
  and visits with a reason (owner's decision). No new permissions; details in PHASE_2G_VERIFICATION.md
- One migration, `20261226000000_visit_close_reason`; the hosted database does not have it, and needs
  `npm run db:migrate` before this version is deployed
- Checks: 67 unit, 132 database, 33 browser tests; lint, type check and build pass
- Checked by hand: Earlier days (no-show of an old appointment), the three 2g fixes, and Phase 2f.
  The printed acknowledgement was checked by browser test only; the list filters were not confirmed one by one
- Open finding: the same allergy can be recorded twice for a patient

## Passkeys and local sign-in (2026-12-26, local; not yet checked by hand)

- The development server on this computer signs in with Employee ID and password only; production
  builds still require a second step
- Added passkeys as an alternative to an authenticator app; an administrator can remove a lost one
- New dependency: `@simplewebauthn/server` and `@simplewebauthn/browser`
- One migration, `20261227000000_passkeys`. **A hosted database needs `npm run db:migrate` (this and
  the Earlier days migration) before this code is deployed, or sign-in fails**
- Checks: 70 unit, 132 database, 34 browser tests; lint, type check and build pass. Not tried with a
  real Windows Hello, phone or security key (the browser test uses a software one)

## Phase 2, step 2h — Service requests and department routing (2026-12-26; deployed to Railway; checked by hand locally)

Built as designed in [PHASE_2H_DESIGN.md](PHASE_2H_DESIGN.md), decisions H1-H7. No schema change and
no change to the permission matrix.

Working:
- A request from an encounter becomes one task per step in the department configuration names:
  branch rule, priority and visit type, insurance condition, dependencies, documents, due time.
- Accept, refuse, start, hold, resume, complete and cancel; assignment by the Department Manager;
  mandatory documents ticked before completion; history, audit and outbox rows.
- Screens: the encounter page (request a service), My Work (department tasks, own requests), the
  patient record (Service requests tab), Administration (Requests not routed).

Differs from, or adds to, the design:
- The reason for holding a task is kept in its history entry; the table has no field for it. It is
  not copied to the audit log.
- Administrators can also cancel a request that could not be routed. The requester cannot.
- Requests without an encounter are supported by the service and tested, but have no screen.

Not built: screens to configure services, routing rules or teams; queue filters and workload;
notifications (outbox rows are written and nothing reads them); orders, results and billing. A
completed laboratory or X-ray task records that work was done, not a result. Production bootstrap
loads no services or routing; the live demonstration received them separately (below).

### Remaining: live workflow testing (not done)

The workflow has been run by hand on the local database only. On the Railway site, nobody has raised
or worked a request. Live routing is in place; the staff for three queues are not.

1. Sign in as `ADMIN001` and give fictional accounts the Laboratory Technician, Radiologist and
   Pharmacist roles in their departments at one branch. Do not give them Hospital Admin.
2. Have a different administrator approve the three clinical roles.
3. Run the steps under "Check by hand: departments and queues", using live accounts that exist.
4. Raise a theatre booking and check the assessment opens before the booking.
5. Record what passed and what failed here.

Also open: a request whose only task is refused stays "Under way" (no screen sends it elsewhere).

### Checked by hand (2026-12-26)

By the project owner on the local database, with the stored rows read afterwards:
- A theatre booking raised by a Paediatrics doctor made the assessment (Anaesthesiology) and a
  blocked booking (General Surgery), with no insurance step.
- Accepting, starting and completing the assessment opened the booking; refusing it with a reason
  was recorded and audited, and the request stayed under way.
- General Medicine and General Surgery were switched off at City Centre; General Surgery was
  switched back on for the check.

### Added later on 2026-12-26 (pushed as 87d4108 and deployed)

- **Department queues** (My Work, `/my-work/queue`): one department at a time, by status (open,
  completed, refused or cancelled), most urgent and oldest first. Same access rule as everywhere else.
- Each task shows Assigned to, Pending on, when it was sent, accepted and completed, who completed it,
  and its history. Each request shows Requested by and its priority.
- A fifth demo service, "Medicine supply" (Pharmacy). It records that the work was done; it is not
  dispensing or stock.
- No schema change and no permission change.

### Live demonstration routing, 2026-12-26

`npm run db:demo-routing` was run by the project owner against the hosted demonstration database and
read back: six services, each performed at all three branches, and the theatre booking rule at each.
Live has no active Laboratory, Radiology or Pharmacy staff to work those queues.

### Check by hand: departments and queues

Local site, fictional patients. Under Administration, Users, create `LAB01` (Laboratory Technician,
Pathology), `RAD01` (Radiologist, Radiology) and `PHARM01` (Pharmacist, Pharmacy) at Lakeview City
Centre, and approve the three roles as an administrator who did not assign them (nobody can
approve a role they assigned).

Run locally by the project owner on 2026-12-26. The database showed the expected task history and
audit entries. The run differed from the steps below: the X-ray was accepted and completed, the
medicine task was the one refused (by `PHARM01`), and a second X-ray request was cancelled.

1. `RECEPTION01` registers a fictional patient and walks them in to Paediatrics with `DOCTOR01`.
2. `DOCTOR01` opens the encounter and requests Complete blood count (urgent), Chest X-ray and
   Medicine supply. Expect three requests, each Under way, pending on its department.
3. `LAB01`, My Work, Department queues: only the blood count. Accept (Assigned to and Pending on
   become LAB01), Start, hold with a reason, Resume, Complete with an outcome.
4. Change Status to Completed: the task is there with its accept and completion times and history.
5. `RAD01`: refuse the X-ray with a reason. It appears under Refused or cancelled.
6. `DOCTOR01` cancels the medicine task with a reason before anyone accepts it.
7. `PHARM01`: that task is under Refused or cancelled; the open queue is empty.
8. `DOCTOR01`, the patient's Service requests tab: all three outcomes, by whom and when.

### Check by hand

Needs a Receptionist, and Doctors in General Medicine, Anaesthesiology and General Surgery of one
demo branch (create them under Administration, Users). Use fictional patients.

1. Reception registers a patient and walks them in to General Medicine.
2. The General Medicine doctor opens the encounter and requests "Operation theatre booking".
   Expect two tasks: the assessment waiting, the booking waiting on it, no insurance step.
3. General Surgery, My Work: the booking is listed with no Accept button.
4. Anaesthesiology, My Work: accept, start, complete the assessment with an outcome.
5. General Surgery now has Accept. The patient record's Service requests tab shows the outcome.
6. Refuse a task without a reason (it must not go through), then with one.
