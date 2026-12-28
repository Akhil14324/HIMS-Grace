# Module registry

The 45 modules of the original handoff (adopted 2026-12-24), in its order and numbering.
Source of truth in code: `src/modules/registry.ts`. Keep both in step.

Status: `scaffolded` means UI exists without real data; `planned` means a placeholder only;
`in-progress` means some working screens exist.
No module is complete. Codes are stable keys: never rename or reuse one.

## Functional modules (45)

| # | Code | Name | Section | Phase | Status | Includes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `patient-registration` | Patient Registration | patients | 2 | in-progress | – |
| 2 | `appointments` | Appointment Management | appointments | 2 | in-progress | – |
| 3 | `opd` | OPD Management | opd | 4 | in-progress | – |
| 4 | `ipd` | IPD Management | ipd | 5 | in-progress | Admission, Bed management |
| 5 | `emergency` | Emergency / Casualty | emergency | 5 | in-progress | – |
| 6 | `discharge-transfer` | Patient Discharge & Transfer | ipd | 5 | in-progress | – |
| 7 | `emr` | EMR / EHR | clinical | 4 | in-progress | Clinical orders, e-Prescription |
| 8 | `doctor-management` | Doctor Management | departments | 3 | in-progress | – |
| 9 | `nursing` | Nursing Management | ipd | 5 | in-progress | – |
| 10 | `icu` | ICU / Critical Care | icu | 8 | in-progress | – |
| 11 | `operation-theatre` | Operation Theatre | operation-theatre | 8 | in-progress | Scheduling, Anaesthesia |
| 12 | `laboratory` | Laboratory Information System | laboratory | 6 | in-progress | – |
| 13 | `radiology` | Radiology Information System / PACS | radiology | 6 | in-progress | PACS |
| 14 | `blood-bank` | Blood Bank | laboratory | 8 | in-progress | – |
| 15 | `dialysis` | Dialysis | clinical | 8 | planned | – |
| 16 | `rehabilitation` | Rehabilitation / Physiotherapy | clinical | 8 | planned | – |
| 17 | `billing` | Hospital Billing | billing | 7 | in-progress | Payments, Tariffs and packages |
| 18 | `insurance` | Insurance / TPA | insurance | 7 | in-progress | – |
| 19 | `accounts-finance` | Accounts & Finance | billing | 7 | in-progress | – |
| 20 | `revenue-cycle` | Revenue Cycle | billing | 7 | planned | – |
| 21 | `pharmacy` | Pharmacy | pharmacy | 6 | in-progress | Dispensing, Pharmacy stock |
| 22 | `inventory` | Inventory & Stores | operations | 9 | in-progress | – |
| 23 | `procurement` | Purchase & Procurement | operations | 9 | in-progress | – |
| 24 | `housekeeping-laundry` | Housekeeping, Laundry & Linen | operations | 9 | planned | – |
| 25 | `diet-kitchen` | Diet & Kitchen | operations | 9 | planned | – |
| 26 | `ambulance-transport` | Ambulance & Transport | emergency | 8 | planned | – |
| 27 | `human-resources` | Human Resources | operations | 9 | in-progress | – |
| 28 | `medical-records` | Medical Records Department (MRD) | patients | 4 | planned | – |
| 29 | `quality-infection-control` | Quality & Infection Control | operations | 9 | in-progress | – |
| 30 | `facility-administration` | Hospital Administration & Facility | administration | 9 | planned | – |
| 31 | `patient-portal` | Patient Portal | patients | 11 | planned | – |
| 32 | `telemedicine` | Telemedicine | appointments | 11 | planned | – |
| 33 | `patient-relationship` | CRM / Patient Relationship | patients | 11 | planned | – |
| 34 | `feedback-complaints` | Feedback & Complaints | patients | 11 | in-progress | – |
| 35 | `queue-token` | Queue & Token | appointments | 2 | planned | – |
| 36 | `equipment-integration` | Medical Equipment Integration | operations | 11 | planned | – |
| 37 | `biomedical-engineering` | Biomedical Engineering | operations | 9 | planned | – |
| 38 | `cssd` | Sterile Supply (CSSD) | operations | 9 | planned | – |
| 39 | `clinical-research` | Clinical Research | operations | 11 | planned | – |
| 40 | `medical-education` | Medical Education | operations | 11 | planned | – |
| 41 | `mortuary` | Mortuary | operations | 9 | planned | – |
| 42 | `medico-legal` | Legal & Medico-Legal Cases | administration | 9 | planned | – |
| 43 | `corporate-health` | Corporate Health | insurance | 11 | planned | – |
| 44 | `home-healthcare` | Home Healthcare | clinical | 11 | planned | – |
| 45 | `clinical-intelligence` | AI & Clinical Intelligence | clinical | 11 | planned | Decision support |

## Platform capabilities (not counted among the 45)

| # | Code | Name | Section | Phase | Status | Includes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `dashboard` | Dashboard | dashboard | 1 | scaffolded | – |
| 2 | `work-queues` | Task & Work Queues | my-work | 3 | in-progress | – |
| 3 | `department-master` | Department & Service Masters | departments | 2 | in-progress | – |
| 4 | `routing` | Smart Department Routing Engine | departments | 2 | in-progress | – |
| 5 | `interdepartment-communication` | Interdepartment Communication | departments | 3 | planned | – |
| 6 | `reports` | Reports & Analytics | reports | 10 | in-progress | – |
| 7 | `users-access` | Users & Access Control | administration | 2 | in-progress | – |
| 8 | `audit-logs` | Audit Logs | administration | 2 | in-progress | – |
| 9 | `hospital-configuration` | Hospital, Branch & Location Configuration | settings | 2 | in-progress | – |
