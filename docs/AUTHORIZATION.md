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
| Super Admin | No patient access |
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

## Assumed, needing confirmation

- D5: the role matrix
- D15: another branch's history is visible only to a clinician currently caring, or in an emergency
- D17: emergency access lasts 4 hours and is reviewed by a Hospital Admin (no second clinical reviewer)
- "Under care" lasts 30 days after closure; 7 days for a planned encounter; 90 for an untouched task

## Limits

- No screen assigns roles yet (step 2e), so only the Super Admin exists in `hims_dev`
- Header patient search, branch selector and dashboard still show demo data, unfiltered
- Dashboard and placeholder pages are open to any signed-in user; they hold no real records
- Demographics are shared across the installation, including between the two demo hospitals
- The Hospital Admin is not actively notified of emergency access; it waits on the review list
- Nothing limits how many patients a clinician can open in an emergency, beyond review
- No audit log screen; `listAudit()` is ready for one
- Roles reach a database only through the seed, which refuses production. A deployment needs its own step
- Actions not built yet (registration, visits, merge, user management) need their checks when written
