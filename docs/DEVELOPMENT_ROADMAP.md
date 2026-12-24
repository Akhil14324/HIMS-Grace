# Development roadmap

Proposed order. Confirm scope with the product owner before starting each phase.

| Phase | Scope | Depends on |
| --- | --- | --- |
| 1 | Foundation, shell, demo dashboard | — (done) |
| 2 | PostgreSQL, first migration, authentication, RBAC, audit logs, hospital/branch and department setup, patient registration with UHID | Team's database |
| 3 | Appointments, tokens, visits and encounters, work queues, routing engine, department messaging | 2 |
| 4 | OPD, EMR, orders, e-prescription, medical records | 3 |
| 5 | Emergency, IPD, beds, nursing | 3 |
| 6 | Laboratory, radiology, pharmacy | 4 |
| 7 | Billing, payments, tariffs, insurance | 4–6 |
| 8 | OT, anaesthesia, ICU, blood bank, ambulance | 5 |
| 9 | Hospital operations, PACS, decision support | 3–7 |
| 10 | Reports and analytics | all |

## Phase 2 entry checklist

- [ ] Module list confirmed
- [ ] Local or shared development PostgreSQL available (never production)
- [ ] Authentication approach chosen (established library or identity provider)
- [ ] Role and permission matrix agreed
- [ ] UHID, visit and encounter number formats agreed
- [ ] Draft Prisma schema reviewed
- [ ] Test framework added (unit and end-to-end)
- [ ] Applicable health-data privacy regulations identified
