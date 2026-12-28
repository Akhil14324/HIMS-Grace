# Permissions, patient scoping, audit and emergency access (step 2d)

**Built and tested locally on 2026-12-24.** The role matrix is the draft in PHASE_2_PLAN.md
section 3, approved by the project owner with the defaults below. **Hospital management has not
confirmed it (D5).**

## What is enforced

| Area | Behaviour |
| --- | --- |
| Guard | `authorize()` in `src/modules/access/service.ts`; refusals are audited |
| Roles | Defined in `modules/access/catalogue.ts`, copied to the database by `npm run db:seed` |
| Assignments | A role missing the hospital, branch or department its scope needs grants nothing |
| Doctors and nurses | See only patients with an open or recently closed encounter or task involving them or their department |
| Laboratory, radiology, pharmacy, department managers | Only patients with such a task or encounter for their department |
| Care limits | Planned encounters count 7 days, untouched open tasks 90 days, closed work 30 days; active encounters do not expire |
| Radiology encounters | Its own, and the one that raised a request sent to it |
| Reception | Records allergies and history without reading them back |
| Insurance | No orders or results until they can be limited to a claim |
| Task lists | Reception, billing and insurance: tasks they raised or their department's |
| Reception, billing, insurance, hospital administrators | Patient demographics across all branches (D1); visits and tasks only within their scope |
| Super Admin | Everything, in every hospital and department (owner, 2026-12-28) |
| Writes | Clinical and department roles need an existing care relationship with the patient |
| Queries | Filtered inside the database, never after fetching |
| Audit | Patient search, view and lists, refusals, emergency access. IDs and counts, never what was typed |
| Emergency access | Doctors and nurses; reason required; one patient; read-only; 4 hours; reviewed by a Hospital Admin who is not the user |

Only one screen is new: **Emergency access** (in the profile menu for those roles).

Verification and open decisions: [PHASE_2D_VERIFICATION.md](PHASE_2D_VERIFICATION.md).

## Writing a protected service

```ts
const access = await authorize(actor, "visit", "read"); // throws AccessDenied
return repository.visitsScoped(access, patientId);       // filters with the access
```

For a write, call `requirePermission(actor, resource, action, { branchId, patientId })`, and record the
audit entry with `recordAudit(entry, tx)` in the same transaction. Pages and actions get the
actor from `requireActor()`. Never accept an actor or a branch from the browser.

## Patients (step 2f)

Writes go through `actingBranch` (`src/modules/patients/write.ts`), so clinical roles need a care
relationship. History and insurance are each checked with their own permission against the patient.
Merged records are one person: care of either opens both. A merge is approved by a Hospital Admin of
the retired record's hospital who did not ask for it; the database also refuses self-approval.

Consent is recorded with patient update permission (Receptionist, Nurse). Wording is drafted by the
Super Admin and approved by a Hospital Admin. Print views need patient update and are audited.

## Administration (step 2e)

Screens are under Administration: users and roles, organisation and departments, services.

| Rule | Behaviour |
| --- | --- |
| Own account | Nobody changes their own roles, password reset or status |
| Roles that wait | Doctor, Nurse, Lab, Radiology, Pharmacy, Clinical Reviewer, Hospital Admin and Super Admin grant nothing until a second administrator approves. A Hospital Admin may approve within their hospital; only a Super Admin may approve a Super Admin. The database refuses self-approval |
| Two-step verification | Required for administrators and all clinical roles |
| Hospital Admin | Only their own hospital; cannot give administrator roles or touch administrators |
| Services and modules | The shared list is changed by the Super Admin only; departments choose what they perform |
| Removal | Nothing is deleted: rows are switched off, roles revoked, accounts deactivated |

Limits:

- With one administrator, nobody can approve the second. `npm run auth:approve-admin`, in an
  interactive terminal with `MIGRATION_DATABASE_URL` set, approves a waiting administrator role (not
  a clinical one) for whoever holds the database password, and audits it as done from the server
- A Super Admin can create that second administrator alone, so could approve their own request
  through it. Both steps are audited; only hospital policy prevents it
- A Hospital Admin changes an account with no current role only if it belonged to their hospital or
  was created from it; otherwise only a Super Admin can. Hospital Admins still see such accounts
- Whoever creates an account sees its one-time password and could sign in first as that person
- Only people holding a role in a hospital can join its teams
- One-time passwords are shown once on screen and handed over in person; nothing is emailed

## Appointments, queues, visits and encounters (step 2g)

Moving or cancelling a queue place uses the `queue` permission (Reception, Doctor, Nurse); priority
and encounters use `encounter`; consultation times and token rules use `organisation` update.
Clinical and department roles are limited to their own department's and their own appointments,
queue places and encounters (`placeWhere`). Patient names appear where the patient permission opens
the patient, and to the doctor booked with a patient who has not arrived (name and Patient ID only,
no record). Check-in creates a planned encounter, which is what starts the care relationship. Only
an encounter's doctor starts or completes it; a colleague takes it over first, with a reason.
Approved by the project owner: decisions G1-G6 in PHASE_2G_VERIFICATION.md.

## Assumed, needing confirmation

- D5: the role matrix
- D15: another branch's history is visible only to a clinician currently caring, or in an emergency
- D17: emergency access lasts 4 hours; either a Hospital Admin or a Clinical Reviewer reviews it (one
  review closes it)
- "Under care" lasts 30 days after closure; 7 days for a planned encounter; 90 for an untouched task

## Limits

- Header patient search, branch selector and dashboard still show demo data, unfiltered
- Dashboard and placeholder pages are open to any signed-in user; they hold no real records
- Demographics are shared across the installation, including between the two demo hospitals
- The Hospital Admin is not actively notified of emergency access; it waits on the review list
- Nothing limits how many patients a clinician can open in an emergency, beyond review
- No audit log screen; `listAudit()` is ready for one
- Roles reach a database only through the seed, which refuses production. A deployment needs its own step
- Actions not built yet (registration, visits, merge, user management) need their checks when written
