# Module list compared with the original handoff

Source: [HIMS_ChatGPT_Handoff.md](../HIMS_ChatGPT_Handoff.md), sections 6 and 12, compared
with `src/modules/registry.ts` on 2026-12-24. **Update:** the recommendation was accepted the same
day. The registry now follows the handoff, and the plan gaps below have been addressed. The
tables show the state before that change.

"H" is the handoff module number; "R" is the registry number. The handoff calls its list a
proposed catalogue whose scope should be configurable.

## Result

| Handoff modules | Count |
| --- | --- |
| Covered | 27 |
| Partly covered | 2 |
| Missing from the registry | 16 |
| Total | 45 |

Both lists have 45 entries, but they are not the same 45.

## Covered (27)

| H | Handoff module | R |
| --- | --- | --- |
| 1 | Patient Registration | 3 |
| 2 | Appointment Management | 5 |
| 3 | OPD Management | 7 |
| 4 | IPD Management | 8, 9 |
| 5 | Emergency/Casualty | 11 |
| 6 | Patient Discharge and Transfer | 8 |
| 7 | EMR/EHR | 13 |
| 9 | Nursing | 10 |
| 10 | ICU/Critical Care | 19 |
| 11 | Operation Theatre | 17, 18 |
| 12 | Laboratory (LIS) | 20 |
| 13 | Radiology (RIS)/PACS | 22, 23 |
| 14 | Blood Bank | 21 |
| 17 | Hospital Billing | 26, 27, 28 |
| 18 | Insurance/TPA | 29 |
| 21 | Pharmacy | 24, 25 |
| 22 | Inventory and Store | 31 |
| 23 | Purchase and Procurement | 30 |
| 24 | Housekeeping, Laundry and Linen | 33, 34 |
| 25 | Diet and Kitchen | 35 |
| 26 | Ambulance and Transport | 12 |
| 27 | Human Resources | 38 |
| 28 | Medical Records (MRD) | 4 |
| 35 | Queue and Token | 6 |
| 37 | Biomedical Engineering | 32 |
| 38 | CSSD | 36 |
| 41 | Mortuary | 37 |

## Partly covered (2)

| H | Handoff module | R | Gap |
| --- | --- | --- | --- |
| 30 | Hospital Administration and Facility | 45 | Configuration only; no facility management |
| 45 | AI and Clinical Intelligence | 16 | Decision support only |

## Missing (16)

Suggested section uses the existing sidebar, so no new menu items are needed.

| H | Handoff module | Suggested section | Suggested phase |
| --- | --- | --- | --- |
| 8 | Doctor Management | Departments | 2 or 3 |
| 15 | Dialysis | Clinical Management | 8 |
| 16 | Rehabilitation/Physiotherapy | Clinical Management | 8 |
| 19 | Accounts and Finance | Billing | 7 |
| 20 | Revenue Cycle | Billing | 7 |
| 29 | Quality and Infection Control | Hospital Operations | 9 |
| 31 | Patient Portal | Patient Management | later |
| 32 | Telemedicine | Appointments | later |
| 33 | CRM/Patient Relationship | Patient Management | later |
| 34 | Feedback and Complaints | Patient Management | later |
| 36 | Medical Equipment Integration | Hospital Operations | later |
| 39 | Clinical Research | Hospital Operations | later |
| 40 | Medical Education | Hospital Operations | later |
| 42 | Legal and Medico-Legal | Administration | 9 |
| 43 | Corporate Health | Insurance | later |
| 44 | Home Healthcare | Clinical Management | later |

## In the registry but not a handoff module (10)

| R | Entry | What it is |
| --- | --- | --- |
| 1 | Dashboard | Platform capability |
| 2 | Task & Work Queues | Platform capability |
| 39 | Department Master | Master data |
| 40 | Smart Department Routing Engine | Central capability (handoff section 5) |
| 41 | Interdepartment Communication | Platform capability |
| 42 | Reports & Analytics | Platform capability |
| 43 | Users & Access Control | Platform capability |
| 44 | Audit Logs | Platform capability |
| 14 | Clinical Orders (CPOE) | Ordering, part of clinical workflows |
| 15 | e-Prescription | Ordering, part of clinical workflows |

## Recommendation

1. Adopt the handoff's 45 as the module list, with stable text codes.
2. List platform capabilities separately; they are always on and not counted in the 45.
3. Treat the registry's finer splits (bed management, payments, tariffs, anaesthesia, PACS,
   pharmacy stock, orders, prescriptions) as features of their parent module.

## Other differences that affect the Phase 2 plan

Found while reading; the plan has not yet been changed for these.

| Handoff says | Proposed Phase 2 plan |
| --- | --- |
| One request may create several linked work items; a service may involve several departments (§5) | Routing picks one rule and creates one item |
| Work items carry required documents and an assigned person or team (§5) | Neither documents nor teams |
| Location setup and `location_id` (§10, §12) | No location table |
| Break-glass access with reason and review (§8, §13) | Excluded |
| Registration captures allergies and insurance details where relevant (§3) | Not included |
| Example Patient ID `HSP-000125` (§3) | Proposes `UH` + sequence + check digit |
| Foundation phase includes appointments, queues, visits and encounters screens (§12) | Tables only; screens in Phase 3 |

Referrals, orders, specimens, prescriptions and invoices are also in the handoff's data
model. They belong to later phases.
