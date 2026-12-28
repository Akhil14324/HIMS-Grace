# Phase 2 plan: database architecture and core foundation

**Status: approved 2026-12-24. Steps 2a (tests), 2b (database), 2c (authentication), 2d (permissions) and 2e (administration screens) are done.** Open decisions in section 10 are
still open; each is needed before the step named there.
Data architecture, diagrams, tables, patient identity and routing are in
[PHASE_2_DATA_MODEL.md](PHASE_2_DATA_MODEL.md).

## 1. Scope

Phase 2 delivers the database, sign-in, permissions, audit, emergency access, organisation
setup, patient registration, and appointments, walk-ins, queues, visits and encounters. It also
builds the service request, work item and routing services with tests; their work queue and
routing configuration **screens** are Phase 3.

The existing dashboard, sidebar and design are preserved. Dashboard figures stay demo data and
stay labelled. Patient search and the branch selector keep their appearance but read the
database. New screens needed: sign-in, forced password change, MFA setup, users, organisation
setup (including locations), patient registration, appointments, queue, visit and encounter,
and emergency access review.

Not included: clinical records and orders, billing, patient portal, ABHA integration, file
uploads, work queue screens.

### Already agreed

| # | Decision |
| --- | --- |
| D1 | One hospital organisation per installation; patients shared across its branches |
| D2 | India; DPDP Act 2023 and Rules 2025 |
| D3 | Own accounts using Better Auth, unless an existing staff login turns up |
| D4 | Staff sign in with employee ID; email optional for the person |

## 2. Authentication recommendation

**Better Auth 1.7.x** (at least 1.7.16) with its username plugin and Prisma adapter, sessions
in PostgreSQL. It runs inside the Next.js server, so Railway needs no extra service.

| Topic | Proposal |
| --- | --- |
| Accounts | Created by an administrator only; public sign-up disabled |
| Sessions | Database-backed, HttpOnly Secure SameSite cookie, cookie cache off |
| Timeouts | 15 minutes idle, 12 hours absolute (absolute limit is likely custom code) |
| Passwords | Library's salted hashing; at least 12 characters; no forced rotation |
| MFA | TOTP; mandatory for administrators and clinical roles |
| Abuse | Rate limit and temporary lockout |
| Reset | Administrator issues a one-time password, changed at next sign-in |
| First Super Admin | Command-line script that prompts for the password |
| Leavers | Deactivate and revoke sessions |

- **Email:** Better Auth expects an email on every account. Staff without one get an internal
  placeholder on a reserved domain (`employee-id@staff.invalid`), flagged so it is never mailed.
  To be proven by a short trial at the start of step 2c.
- Do not enable the library's admin plugin; user management goes through audited services.
- Alternative: the hospital's identity provider, with roles still in our database.

### Server-side enforcement

Every service function and server action calls one guard:

1. Load the session and check the user is active.
2. Resolve the user's active role assignments.
3. Check `resource:action`, then the scope: installation, hospital, branch, department,
   assigned patient, or self.
4. Filter queries by that scope in the repository, never after fetching.
5. Audit sensitive successes and all denials.

`proxy.ts`, layouts and hidden buttons are convenience only. The `hims_branch` cookie may only
choose among branches the user already holds. A request for a record outside scope returns
"not found", unless the user holds an active emergency access grant for that patient (data model,
section 7). PostgreSQL row-level security is a possible second barrier (decision D12).

## 3. Role and permission matrix

### Scope of each role

| Role | Scope | Patient access |
| --- | --- | --- |
| Super Admin | Installation | Everything, in every hospital (owner, 2026-12-28) |
| Hospital Admin | Hospital | Demographics, merge approval |
| Receptionist | Assigned branches | Demographics, appointments |
| Doctor | Branch and department | Clinical, only patients under their care |
| Nurse | Branch and department or ward | Clinical, only patients in their department |
| Laboratory Technician | Laboratory departments | Only patients with a task for their department |
| Radiologist | Radiology departments | Only patients with a task for their department |
| Pharmacist | Pharmacy departments | Prescriptions and allergies for dispensing |
| Billing Executive | Branch | Demographics and charges, no clinical notes |
| Insurance Executive | Branch | Demographics, claims and required supporting documents |
| Department Manager | Own departments | Department work list; no extra clinical rights |
| Clinical Reviewer | Hospital | Reviews emergency access only; approved and MFA like other clinical roles |
| Patient | Self | Own records only; **portal not built, role disabled** |

"Under their care" means an open encounter or work item links the user or their department to
the patient, within a set period after it closes.

A person can hold several roles, for example Doctor and Department Manager.

### Administration and registration (Phase 2)

R read, C create, U update, A approve, – none.

| Role | Users and roles | Organisation and departments | Modules, services, routing | Patient demographics | Patient merge | Audit log |
| --- | --- | --- | --- | --- | --- | --- |
| Super Admin | RCUA | RCUA | RCUA | RCUA | RCUA | R |
| Hospital Admin | RCU | RCU | RCU | R | RA | R (own hospital) |
| Receptionist | – | R | R | RCU | C (request) | – |
| Doctor | – | R | R | R | C (request) | – |
| Nurse | – | R | R | RU | – | – |
| Lab Technician | – | R | R | R | – | – |
| Radiologist | – | R | R | R | – | – |
| Pharmacist | – | R | R | R | – | – |
| Billing Executive | – | R | R | R | – | – |
| Insurance Executive | – | R | R | R | – | – |
| Department Manager | R (own dept) | R | R | R | – | R (own dept tasks) |
| Clinical Reviewer | – | R | R | – | – | – |
| Pathologist | – | R | R | R | – | – |
| Radiology Technician | – | R | R | R | – | – |
| Billing Head | – | R | R | R | – | – |
| Cashier | – | R | R | R | – | – |
| Store Keeper | – | R | R | – | – | – |
| Quality Officer | – | R | R | R | – | – |
| HR Executive | – | R | R | – | – | – |
| Accountant | – | R | R | – | – | – |
| Patient | – | – | – | R (self) | – | – |

### Clinical intake, coverage and emergency access

| Role | Allergies and history | Insurance details | Emergency access |
| --- | --- | --- | --- |
| Super Admin | RCUA | RCUA | RCUA |
| Hospital Admin | – | R | R and review |
| Receptionist | C (unverified) | RCU | – |
| Clinical Reviewer | – | – | R and review |
| Doctor | RCU and verify | R | invoke |
| Nurse | RCU and verify | – | invoke |
| Pharmacist | R | – | – |
| Billing Executive | – | R | – |
| Insurance Executive | – | RCU | – |
| Billing Head | – | R | – |
| Cashier | – | R | – |
| All other roles | – | – | – |

### Care and business resources

| Role | Appointments | Visits | Queue | Encounters and notes | Orders | Results and reports | Dispensing | Billing | Insurance | Work items |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Super Admin | RCUA | RCUA | RCUA | RCUA | RCUA | RCUA | RCUA | RCUA | RCUA | RCUA |
| Hospital Admin | R | R | – | – | – | – | – | R | R | R |
| Receptionist | RCU | RC | U | – | – | – | – | RC | R | RC |
| Doctor | R | RCU | U | RCUA | RCU | R | R | – | – | RCU |
| Nurse | R | RU | U | RCU | R | R | R | – | – | RCU |
| Lab Technician | – | R | – | – | R | RCU | – | – | – | RU |
| Radiologist | – | R | – | R | R | RCUA | – | – | – | RU |
| Pharmacist | – | R | – | – | R | R | RCU | RC | – | RU |
| Billing Executive | R | R | – | – | R | – | R | RCU | R | RU |
| Insurance Executive | – | R | – | – | – | – | – | R | RCU | RCU |
| Department Manager | R | R | – | – | R | – | – | – | – | RCUA |
| Pathologist | – | R | – | – | R | RCUA | – | – | – | RU |
| Radiology Technician | – | R | – | – | R | RCU | – | – | – | RU |
| Billing Head | R | R | – | – | R | – | R | RCUA | R | RU |
| Cashier | R | R | – | – | – | – | – | RC | R | – |
| Patient | R (self) | R (self) | – | – | – | R (self, released) | – | R (self) | R (self) | – |

### Money, stock, admission and settings (added 2026-12-26)

Approved by the project owner with the module data specification; hospital management has not confirmed them.

| Role | Prices | Payments | Approvals | Stock | Admissions | Settings |
| --- | --- | --- | --- | --- | --- | --- |
| Super Admin | RCUA | RCUA | RCUA | RCUA | RCUA | RCUA |
| Hospital Admin | RCU | R | RCA | RA | RA | RCU |
| Receptionist | R | RC | RC | – | RC | – |
| Doctor | R | – | – | – | RCU | – |
| Nurse | – | – | – | R | RU | – |
| Pharmacist | R | RC | RC | RCU | R | – |
| Billing Executive | R | RC | RC | – | R | – |
| Billing Head | RCU | RCUA | RCA | – | R | – |
| Cashier | R | RC | RC | – | R | – |
| Store Keeper | – | – | – | RCU | – | – |
| Accountant | – | – | – | R | – | – |
| Insurance Executive | R | – | – | – | R | – |

### Blood, staff, quality, accounts and feedback (added 2026-12-28)

Starting values with the modules of that day; hospital management has not confirmed them. Three roles are new: Quality
Officer, HR Executive and Accountant, each for one or more branches.

| Role | Blood | Staff | Quality | Finance | Feedback |
| --- | --- | --- | --- | --- | --- |
| Super Admin | RCUA | RCUA | RCUA | RCUA | RCUA |
| Hospital Admin | R | RCUA | RCUA | RA | RCUA |
| Receptionist | – | – | – | – | RC |
| Doctor | RC | – | RC | – | – |
| Nurse | R | – | RC | – | RC |
| Lab Technician | RU | – | – | – | – |
| Pathologist | RUA | – | RC | – | – |
| Billing Head | – | – | – | RA | – |
| Department Manager | – | RCUA | R | – | RU |
| Quality Officer | – | – | RCUA | – | RCUA |
| HR Executive | – | RCUA | – | – | – |
| Accountant | – | – | – | RCU | – |

A = sign clinical notes and reports, or approve reassignment and cancellation of tasks.
Nobody may change their own roles, approve their own merge request, or edit the audit log.
Approved by the project owner on 2026-12-24 with these least-privilege defaults; hospital
management still has to confirm them (D5):

- Reception records allergies and history but does not read them back
- Insurance has no orders or results until they can be limited to a claim
- Reception, billing and insurance see only tasks they raised, or their department's
- Radiology sees its own encounters and the one that raised a request
- Planned encounters count as care for 7 days, untouched tasks for 90; active encounters do not expire
- Kept: pharmacists read allergies and conditions; demographics are shared across one organisation

## 4. Department and module architecture

- **Module:** a software capability. **Department:** an organisational unit in a branch.
  **Service:** something requested from a department.
- Department ↔ module and service ↔ department are many-to-many configuration tables.
- No department code or name appears in application logic; routing reads configuration.

### Module registry

The registry now holds the handoff's 45 modules with stable codes, and 9 platform capabilities
that are not counted among them ([MODULE_REGISTRY.md](MODULE_REGISTRY.md)). The earlier
comparison is kept in [HANDOFF_COMPARISON.md](HANDOFF_COMPARISON.md). Finer parts such as beds,
payments, anaesthesia and prescriptions are features of their parent module.

The handoff's 100 departments are listed in [DEPARTMENT_CATALOGUE.md](DEPARTMENT_CATALOGUE.md).
Step 2b preparation: [PHASE_2B_SETUP.md](PHASE_2B_SETUP.md).

## 5. Security and data protection

- Server-side checks and scoped queries on every access (section 2).
- Audit: sign-in and failures, user and role changes, configuration, patient create, update,
  view, search, merge, emergency access, denials and exports. A change and its audit entry share a transaction.
- Audit entries hold IDs and field names, not patient values.
- Separate database users: migrations (owner) and application (no schema changes; no update or
  delete on append-only tables).
- Secrets only in `.env` locally and Railway variables when hosted; validated at start-up;
  never prefixed `NEXT_PUBLIC_`; different in every environment.
- No patient data in URLs or logs. Add a Content Security Policy.
- Fictional seed data only. Seeding refuses to run in production.
- TLS in transit; encryption at rest for the database and backups (confirm what Railway provides).
- Signed records are preserved and amended by new version: data model, section 8.
- DPDP: record notice version and consent; plan access, correction, breach and retention
  processes with legal advice. The main obligations are due by 13 May 2027
  ([overview](https://www.ey.com/en_in/insights/cybersecurity/transforming-data-privacy-digital-personal-data-protection-rules-2025)).
  This plan is not a compliance assessment.

## 6. Local PostgreSQL setup

| Item | Requirement |
| --- | --- |
| Server | PostgreSQL, same major version as Railway (18 proposed; confirm with the team) |
| Install | `winget install PostgreSQL.PostgreSQL.18` (available; not installed yet) |
| Databases | `hims_dev`, `hims_test`, plus a shadow database for migration development |
| Users | `hims_migrator` (owner), `hims_app` (restricted) |
| Extensions | `pg_trgm` (name matching), `btree_gist` (appointment overlap) |
| Network | Listen on localhost only |
| Variables | `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` |

Docker is an alternative if the team standardises on it.

**Migrations:** `prisma migrate dev` locally, committed to Git, applied elsewhere only with
`prisma migrate deploy`. Never edit an applied migration; never use `db push` or
`migrate reset` against shared or production data. Destructive changes go in two releases
(add and copy, then remove). Test early that Prisma leaves the hand-written SQL alone.

## 7. Railway integration (for the team, later)

| Area | Requirement |
| --- | --- |
| Environments | Separate staging and production, each with its own database and secrets |
| Connection | App uses the private-network `DATABASE_URL` reference ([Railway docs](https://docs.railway.com/databases/postgresql)) |
| Migrations | `prisma migrate deploy` as a pre-deploy command, using the migrator user |
| Build | `npm ci` (runs `prisma generate`), `npm run build`, start with `npm start` |
| Runtime | A Node version within `package.json` `engines`; confirm Railway support |
| Users and extensions | Create the restricted app user and enable extensions once per database |
| Connections | Set the pool size for the number of app instances |
| Backups | Enable [backups](https://docs.railway.com/guides/postgres-backups-restores) and point-in-time recovery; rehearse a restore |
| Health | Health check route that exposes no data |
| Residency | Confirm available region and whether health data may be stored outside India |

Compatibility with the team's backend setup is unconfirmed (decision D9).

## 8. Implementation sequence

Each step ends with `npm run check`, tests and updated docs, then waits for review.

| Step | Work | Done when |
| --- | --- | --- |
| 2a | Test tooling; tests that lock current dashboard and navigation | Tests pass against Phase 1 unchanged |
| 2b | Local PostgreSQL, final schema, first migrations, fictional seed including modules | Empty database migrates and seeds; constraint tests pass |
| 2c | Better Auth, sessions, MFA, first administrator | No page or action reachable signed out |
| 2d | Permission guard, scoped repositories, audit log, emergency access | Every role has allow and deny tests; branch isolation proven |
| 2e | Hospital, branch, location, department, team, module, service and user screens | An administrator onboards a receptionist and a department |
| 2f | Patient registration with allergies, history and insurance; search, duplicates, merge | Concurrent registrations get distinct IDs; merge reverses cleanly |
| 2g | Appointments, walk-ins, queues and tokens, visits, encounters | A returning patient is booked, queued and seen with new visit and encounter IDs (built; manually verified, known defects open) |
| 2h | Service requests, work items, routing engine | Routing tests pass, including several tasks, unrouted and dependency cases |
| 2i | Security review; Railway readiness checklist | Findings fixed or recorded |

Real patient data stays out until a security review, a tested restore and HTTPS hosting are
in place.

## 9. Testing strategy

| Layer | Tool | Covers |
| --- | --- | --- |
| Unit | Vitest | ID formatting, permission decisions, routing choice, status transitions |
| Integration | Vitest against real PostgreSQL (`hims_test`) | Constraints, migrations, repositories, transactions, concurrency |
| End to end | Playwright | Dashboard, all 20 navigation items, sidebar at three widths, search, branch switch, sign-in, registration, appointment to encounter |

| Area | Must prove |
| --- | --- |
| Dashboard and navigation | Behaviour is unchanged from Phase 1 apart from requiring sign-in |
| Database constraints | Duplicate UHID, mismatched patient or branch, invalid states and audit edits are rejected |
| Patient identity | Unique UHIDs under parallel registration; new visit and encounter IDs each time; duplicates warned; merge and reversal |
| Permissions | Matrix-driven: each role and resource, allowed and denied, calling the server directly |
| Branch isolation | A user in branch A cannot read, search, update or infer branch B's operational data |
| Routing | One request to several tasks, rule priority, inactive department, unrouted, double submission, documents, dependencies, event history |
| Emergency access | Reason required, read-only, expires, audited, cannot self-review |
| Queues | Unique tokens under parallel check-in |

Patient demographics are shared across branches (D1), so isolation applies to visits,
encounters, work items and other operational data. Tests use fictional data only.

## 10. Decisions requiring confirmation

| # | Question | Recommendation |
| --- | --- | --- |
| D5 | Is the role matrix right? | Review with a hospital administrator |
| D6 | Patient, visit and encounter ID formats | `HSP-000125` as in the handoff; others in data model, section 5 |
| D7 | Mandatory registration fields | Given name, sex, date of birth or age, mobile or reason; guardian for children |
| D8 | Development database | Install PostgreSQL 18 locally |
| D9 | Does the team's backend accept PostgreSQL, Prisma 7 and this monolith? | Confirm before 2b |
| D11 | Should merge need a second person? | Yes |
| D12 | Add PostgreSQL row-level security? | Not yet; revisit at 2i |
| D14 | Patient portal | Later phase; role stays disabled |
| D15 | May a clinician see another branch's clinical history for a shared patient? | Only with a current care relationship or emergency access, audited |
| D16 | Where will patient documents be stored? | Decide before file uploads; Phase 2 has checklists only |
| D17 | Emergency access: who reviews, and how long does it last? | Hospital Admin with a clinical reviewer; 4 hours |

D10 (adopt the handoff's 45 modules) was settled on 2026-12-24. D13 is settled by including the
appointment and visit screens, following the handoff's foundation phase.

**Before 2b:** D6, D8, D9. **Before 2d:** D5,
D15, D17. **Before 2f:** D7, D11. D16 can follow.
