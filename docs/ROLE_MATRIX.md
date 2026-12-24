# Role and permission matrix (implemented)

Generated from `src/modules/access/catalogue.ts`. **Approved by the project owner on 2026-12-24; hospital management has not confirmed it (D5).**
R read, C create, U update, A approve or sign, – none. The Patient role is disabled and grants nothing.
No role can delete.

| Resource | Super | HospAdm | Recep | Doctor | Nurse | Lab | Radiol | Pharm | Billing | Insur | DeptMgr | ClinRev |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| user | RCU | RCU | – | – | – | – | – | – | – | – | R | – |
| organisation | RCU | RCU | R | R | R | R | R | R | R | R | R | R |
| catalogue | RCU | RCU | R | R | R | R | R | R | R | R | R | R |
| patient | – | R | RCU | R | RU | R | R | R | R | R | R | – |
| patient-merge | – | RA | C | C | – | – | – | – | – | – | – | – |
| audit-log | R | R | – | – | – | – | – | – | – | – | R | – |
| clinical-history | – | – | C | RCUA | RCUA | – | – | R | – | – | – | – |
| coverage | – | R | RCU | R | – | – | – | – | R | RCU | – | – |
| emergency-access | – | RA | – | C | C | – | – | – | – | – | – | RA |
| appointment | – | R | RCU | R | R | – | – | – | R | – | R | – |
| visit | – | R | RC | RCU | RU | R | R | R | R | R | R | – |
| encounter | – | – | – | RCUA | RCU | – | R | – | – | – | – | – |
| order | – | – | – | RCU | R | R | R | R | R | – | R | – |
| result | – | – | – | R | R | RCU | RCUA | R | – | – | – | – |
| dispensing | – | – | – | R | R | – | – | RCU | R | – | – | – |
| billing | – | R | R | – | – | – | – | R | RCU | R | – | – |
| insurance | – | R | R | – | – | – | – | – | R | RCU | – | – |
| work-item | – | R | RC | RCU | RCU | RU | RU | RU | RU | RCU | RCUA | – |

| Column | Role | Scope | Exception |
| --- | --- | --- | --- |
| Super | Super Admin | INSTALLATION |  |
| HospAdm | Hospital Admin | HOSPITAL |  |
| Recep | Receptionist | BRANCH |  |
| Doctor | Doctor | ASSIGNED | setup lists and emergency access: BRANCH |
| Nurse | Nurse | ASSIGNED | setup lists and emergency access: BRANCH |
| Lab | Laboratory Technician | DEPARTMENT | setup lists and emergency access: BRANCH |
| Radiol | Radiologist | DEPARTMENT | setup lists and emergency access: BRANCH |
| Pharm | Pharmacist | DEPARTMENT | setup lists and emergency access: BRANCH |
| Billing | Billing Executive | BRANCH |  |
| Insur | Insurance Executive | BRANCH |  |
| DeptMgr | Department Manager | DEPARTMENT | setup lists and emergency access: BRANCH |
| ClinRev | Clinical Reviewer | HOSPITAL | needs a second approver and two-step verification |

Scope: INSTALLATION everything; HOSPITAL and BRANCH that place (patient demographics and history are
shared across all places); ASSIGNED patients under the user's or department's care; DEPARTMENT
patients and work of one department.

Narrowed further than the letters show: reception, billing and insurance see only tasks they raised
or their department's; radiology sees its own encounters and the one that raised a request.
