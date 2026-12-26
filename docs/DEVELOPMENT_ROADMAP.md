# Development roadmap

**Order replaced on 2026-12-27.** The approved [build blueprint](BUILD_BLUEPRINT.md) sets the order:
shared core with prices and billing first, then departments in parallel. The table below still gives
each module's phase number, which `src/modules/registry.ts` stores; it no longer gives the order.

| Phase | Scope | Depends on |
| --- | --- | --- |
| 1 | Foundation, shell, demo dashboard | — (done) |
| 2 | Database, sign-in, RBAC, audit, organisation and service masters, patient registration, appointments, queues, visits, encounters, routing engine | Team's database |
| 3 | Work queue and routing configuration screens, interdepartment messaging, doctor management | 2 |
| 4 | OPD, EMR, orders, e-prescription, medical records | 3 |
| 5 | Emergency, IPD, discharge and transfer, nursing | 3 |
| 6 | Laboratory, radiology, pharmacy | 4 |
| 7 | Billing, insurance, accounts, revenue cycle | 4–6 |
| 8 | OT, ICU, blood bank, ambulance, dialysis, rehabilitation | 5 |
| 9 | Hospital operations, quality, medico-legal | 3–7 |
| 10 | Reports and analytics | all |
| 11 | Patient portal, telemedicine, CRM, feedback, home and corporate health, research, education, device integration, AI | 2–10 |

Approved plan (2026-12-24): [PHASE_2_PLAN.md](PHASE_2_PLAN.md) and
[PHASE_2_DATA_MODEL.md](PHASE_2_DATA_MODEL.md).

| Step | Work |
| --- | --- |
| 2a | Test tooling and tests for current behaviour (done) |
| 2b | Local PostgreSQL, schema, migrations, fictional seed (done) |
| 2c | Sign-in, sessions, MFA (done) |
| 2d | Permissions, scoping, audit, emergency access (done) |
| 2e | Organisation, catalogue and user screens (done) |
| 2f | Patient registration, duplicates, merge (done) |
| 2g | Appointments, queues, visits, encounters (done) |
| 2h | Service requests, work items, routing engine (done and deployed; live workflow not yet tested) |
| 2i | Hardening and Railway readiness (built, not deployed) |

Phase 3 then adds the work queue and routing configuration screens on these services.

## Phase 2 entry checklist

- [x] Phase 2 plan approved (2026-12-24)
- [x] Module list taken from the original HIMS handoff (2026-12-24)
- [x] Local or shared development PostgreSQL available (never production)
- [x] Authentication approach chosen (Better Auth, 2026-12-24)
- [ ] Role and permission matrix agreed
- [ ] UHID, visit and encounter number formats agreed
- [ ] Draft Prisma schema reviewed
- [x] Test framework added (unit and end-to-end)
- [ ] Applicable health-data privacy regulations identified
