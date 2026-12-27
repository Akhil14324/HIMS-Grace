# Role and permission matrix (implemented)

Generated from `src/modules/access/catalogue.ts`. **Approved by the project owner on 2026-12-24; hospital management has not confirmed it (D5).**
R read, C create, U update, A approve or sign, – none. The Patient role is disabled and grants nothing.
No role can delete.

| Resource | Super | HospAdm | Recep | Doctor | Nurse | Lab | Pathol | RadTech | Radiol | Pharm | Billing | BillHead | Cashier | Store | Insur | DeptMgr | ClinRev |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| user | RCU | RCU | – | – | – | – | – | – | – | – | – | – | – | – | – | R | – |
| organisation | RCU | RCU | R | R | R | R | R | R | R | R | R | R | R | R | R | R | R |
| catalogue | RCU | RCU | R | R | R | R | R | R | R | R | R | R | R | R | R | R | R |
| patient | – | R | RCU | R | RU | R | R | R | R | R | R | R | R | – | R | R | – |
| patient-merge | – | RA | C | C | – | – | – | – | – | – | – | – | – | – | – | – | – |
| audit-log | R | R | – | – | – | – | – | – | – | – | – | – | – | – | – | R | – |
| clinical-history | – | – | C | RCUA | RCUA | – | – | – | – | R | – | – | – | – | – | – | – |
| coverage | – | R | RCU | R | – | – | – | – | – | – | R | R | R | – | RCU | – | – |
| emergency-access | – | RA | – | C | C | – | – | – | – | – | – | – | – | – | – | – | RA |
| appointment | – | R | RCU | R | R | – | – | – | – | – | R | R | R | – | – | R | – |
| visit | – | R | RC | RCU | RU | R | R | R | R | R | R | R | R | – | R | R | – |
| queue | – | – | U | U | U | – | – | – | – | – | – | – | – | – | – | – | – |
| encounter | – | – | – | RCUA | RCU | – | – | – | R | – | – | – | – | – | – | – | – |
| order | – | – | – | RCU | R | R | R | R | R | R | R | R | – | – | – | R | – |
| result | – | – | – | R | R | RCU | RCUA | RCU | RCUA | R | – | – | – | – | – | – | – |
| dispensing | – | – | – | R | R | – | – | – | – | RCU | R | R | – | – | – | – | – |
| billing | – | R | RC | – | – | – | – | – | – | RC | RCU | RCUA | RC | – | R | – | – |
| insurance | – | R | R | – | – | – | – | – | – | – | R | R | R | – | RCU | – | – |
| work-item | – | R | RC | RCU | RCU | RU | RU | RU | RU | RU | RU | RU | – | – | RCU | RCUA | – |
| price | RCU | RCU | R | R | – | – | – | – | – | R | R | RCU | R | – | R | – | – |
| payment | – | R | RC | – | – | – | – | – | – | RC | RC | RCUA | RC | – | – | – | – |
| approval | – | RCA | RC | – | – | – | – | – | – | RC | RC | RCA | RC | – | – | – | – |
| stock | – | RA | – | – | R | – | – | – | – | RCU | – | – | – | RCU | – | – | – |
| admission | – | RA | RC | RCU | RU | – | – | – | – | R | R | R | R | – | R | – | – |
| setting | RCU | RCU | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – |

| Column | Role | Scope | Exception |
| --- | --- | --- | --- |
| Super | Super Admin | INSTALLATION |  |
| HospAdm | Hospital Admin | HOSPITAL |  |
| Recep | Receptionist | BRANCH |  |
| Doctor | Doctor | ASSIGNED | setup lists and emergency access: BRANCH |
| Nurse | Nurse | ASSIGNED | setup lists and emergency access: BRANCH |
| Lab | Laboratory Technician | DEPARTMENT | setup lists and emergency access: BRANCH |
| Pathol | Pathologist | DEPARTMENT | setup lists and emergency access: BRANCH |
| RadTech | Radiology Technician | DEPARTMENT | setup lists and emergency access: BRANCH |
| Radiol | Radiologist | DEPARTMENT | setup lists and emergency access: BRANCH |
| Pharm | Pharmacist | DEPARTMENT | setup lists and emergency access: BRANCH |
| Billing | Billing Executive | BRANCH |  |
| BillHead | Billing Head | BRANCH |  |
| Cashier | Cashier | BRANCH |  |
| Store | Store Keeper | BRANCH |  |
| Insur | Insurance Executive | BRANCH |  |
| DeptMgr | Department Manager | DEPARTMENT | setup lists and emergency access: BRANCH |
| ClinRev | Clinical Reviewer | HOSPITAL | needs a second approver and two-step verification |

Scope: INSTALLATION everything; HOSPITAL and BRANCH that place (patient demographics and history are
shared across all places); ASSIGNED patients under the user's or department's care; DEPARTMENT
patients and work of one department.

Narrowed further than the letters show: reception, billing and insurance see only tasks they raised
or their department's; radiology sees its own encounters and the one that raised a request.

## How step 2g uses these (approved 2026-12-25, PHASE_2G_VERIFICATION.md)

| Action | Permission | Roles |
| --- | --- | --- |
| Book, move, cancel, no-show | appointment create / update | Receptionist |
| Check in, walk-in | visit create (and appointment update for a booking) | Receptionist; Doctor only for a patient already under their care |
| See a queue | visit read | Roles with visit read |
| Call, hold, cancel a queue place | queue update | Receptionist, Doctor, Nurse |
| Set priority, cancel a planned encounter | encounter update | Doctor, Nurse |
| Take over, start and complete a consultation | encounter approve | Doctor |
| Consultation times, leave, token rules | organisation update | Super Admin, Hospital Admin |
