# HIMS Project --- ChatGPT Handoff Document

**Purpose:** Continue the Hospital Information Management System (HIMS)
research and product-design work in a new ChatGPT conversation.

**Current stage:** Requirements research and system design.\
**Important:** Do not create a coding/development prompt unless
explicitly requested. The current goal is to understand the complete
HIMS, its modules, workflows, department connections, security, data
model, and screen designs.

------------------------------------------------------------------------

## 1. Project vision

Build an integrated Hospital Information Management System (HIMS), not a
collection of disconnected department applications.

The system should maintain one permanent patient identity and connect
registration, appointments, OPD, IPD, doctors, nursing, laboratory,
radiology, pharmacy, billing, insurance, OT, bed management, referrals,
reports, and the patient portal.

When a doctor or authorized staff member requests a service or triggers
a process, the system should create a trackable work item and route it
to the correct department automatically.

The HIMS should support: - New and returning patients. - Multiple visits
and clinical encounters for one patient. - Doctor consultations,
clinical notes, diagnoses, prescriptions, reports, and referrals. -
Referrals between doctors and departments. - Laboratory, radiology,
pharmacy, billing, insurance, admission, OT, and discharge workflows. -
Patient access to authorized prescriptions, reports, referrals,
appointments, and bills. - Secure sharing, consent, role-based access,
and audit trails. - Department work queues, task ownership, status
tracking, and notifications.

## 2. Key design principles

1.  **One Patient Master:** Never create a separate patient identity for
    each department.
2.  **Separate patient, visit, and encounter:**
    -   Patient = permanent identity, e.g. `HSP-000125`.
    -   Visit = one hospital attendance.
    -   Encounter = one clinical interaction during a visit, such as a
        General Medicine consultation.
    -   A patient can have many visits; a visit can have many
        encounters.
3.  Keep prescriptions, orders, reports, invoices, admissions, and
    documents linked to the relevant patient and visit/encounter.
4.  Preserve historical clinical records. Signed prescriptions and notes
    should not be silently overwritten; use amendments with history.
5.  Separate a doctor's prescription from pharmacy dispensing.
6.  Separate a service order from its specimen, result, and final
    report.
7.  Separate clinical discharge authorization from financial settlement.
8.  Use configurable department/service mappings because hospital
    structures differ.
9.  Every important action should be traceable through an audit log.
10. Prefer a modular monolith with clear module boundaries initially,
    rather than splitting every module into a microservice.

## 3. Patient identity and visit workflow

### New patient

1.  Reception searches for an existing patient to prevent duplicates.
2.  If no match exists, create the patient master record.
3.  Generate a permanent unique Patient ID.
4.  Capture required demographics, contact information, emergency
    contact, relevant history/allergies, and applicable
    identity/insurance details and consent.
5.  Create an appointment or walk-in queue entry.
6.  When the patient attends, create a new Visit ID and route the
    patient to the appropriate department.

### Existing patient

1.  Search using Patient ID or another approved identifier.
2.  Verify the patient's identity.
3.  Open the existing patient profile.
4.  Retrieve authorized prior visits, prescriptions, reports, referrals,
    and history.
5.  Create a new Visit ID and the relevant Encounter ID.
6.  Assign the department, doctor, and queue.
7.  Keep the same permanent Patient ID.

### Example identifiers

-   Patient ID: `HSP-000125` --- stays with the patient.
-   Visit ID: a new ID for each attendance.
-   Encounter ID: a new ID for each clinical interaction.

Do not treat an old prescription as automatically current. Show its
date, author, status, and context.

## 4. Example end-to-end patient journey

Example patient: Ravi Kumar, Patient ID `HSP-000125`.

### A. OPD consultation

1.  Patient registers or checks in.
2.  Queue/token is generated.
3.  Nursing staff may record vitals.
4.  Doctor opens the patient profile and reviews authorized history,
    allergies, earlier prescriptions, and reports.
5.  Doctor records symptoms, examination, diagnosis, and plan.
6.  Doctor may create a prescription, laboratory order, radiology order,
    referral, or admission request.
7.  Each action creates a linked record and, where needed, a department
    work item.

### B. Laboratory

1.  Doctor orders a test, such as CBC.
2.  The order appears in the laboratory work queue.
3.  Lab staff accept the order and collect the sample.
4.  A barcode/sample ID is generated.
5.  Sample moves through collection, processing, and verification.
6.  Authorized staff approve the report.
7.  The requesting doctor is notified when the report is approved.
8.  The report is linked to the correct patient, visit, and order.

Keep distinct records for: - Service request/order. - Specimen/sample. -
Observations/test results. - Diagnostic report.

If a sample is rejected, retain the reason and history. A recollection
should create a new sample record.

### C. Pharmacy

1.  Prescription reaches the pharmacy queue.
2.  Pharmacist checks medicine availability, batch, expiry, and
    quantity.
3.  Pharmacist records what was actually dispensed.
4.  Inventory is updated.
5.  Dispensing and relevant charges are linked to the patient and visit.
6.  Patient medication history reflects the actual dispensing event.

The pharmacist must not silently alter the doctor's prescription. Any
substitution or change must follow authorized hospital policy and be
traceable.

### D. Billing

Charges may arise from consultations, tests, imaging, medicines
dispensed, procedures, admission, and other services.

Support: - Invoices and itemized charges. - Full and partial payments. -
Cash, card, UPI, and configured payment methods. - Authorized
discounts. - Refunds and cancellations. - Outstanding balances. -
Insurance/TPA claims and settlement. - Receipts and payment history.

Billing should reference the source service/order/dispensing event. It
should not become the source of clinical truth. Clinical discharge and
financial settlement are separate workflows, subject to hospital policy
and authorized exceptions.

### E. Doctor-to-doctor referral

Example: Dr. Suresh (General Medicine) refers Ravi to Dr. Priya
(Cardiology).

1.  Dr. Suresh creates a referral with reason, priority, target
    department/doctor, diagnosis or provisional diagnosis, and relevant
    clinical notes.
2.  The referring doctor selects the records that should be shared.
3.  The system generates a Referral ID and sends a work item to the
    receiving department queue.
4.  Dr. Priya receives a notification and opens the authorized referral.
5.  Dr. Priya can view the referral reason, relevant history, the
    referring doctor's prescription, and selected reports/documents.
6.  Dr. Priya creates a separate encounter and a new prescription.
7.  The original prescription remains unchanged; the new prescription is
    a separate record.
8.  The patient portal can show both prescriptions and the consultation
    history, according to access policy.

Referral access should be limited to relevant information and an
appropriate time period, subject to consent and applicable rules. Log
views, downloads, and changes.

### F. Admission, IPD, OT, and discharge

1.  Doctor creates an admission request.
2.  Admission department processes the request.
3.  Bed Management checks availability.
4.  Bed assignment is confirmed.
5.  Nursing receives the assignment.
6.  Relevant orders/tasks are routed to pharmacy, lab, radiology,
    billing, and other departments.
7.  Doctor and nursing staff record inpatient progress.
8.  If surgery is needed, create an OT workflow.
9.  At discharge, complete the discharge summary, medication
    reconciliation, nursing documentation, authorized financial
    workflow, discharge authorization, bed release,
    housekeeping/cleaning task, and medical-record completion.

Bed states should include available, reserved, occupied, cleaning, and
maintenance/unavailable. A bed becomes occupied only after confirmed
admission and assignment. A transfer should close the previous bed
assignment and create a new one.

### G. OT workflow

-   Surgery request.
-   OT scheduling and room allocation.
-   Surgeon and anaesthetist assignment.
-   Anaesthesia assessment.
-   Pre-operative tests and clinical clearance.
-   Insurance preauthorization, if applicable.
-   Bed/recovery planning.
-   Pharmacy, inventory, and blood-bank coordination.
-   Consent and safety checklist.
-   Procedure and operation notes.
-   PACU/recovery.
-   Transfer to ICU or ward.
-   Relevant billing and post-operative documentation.

Insurance authorization is financial approval; it is not clinical
approval to perform surgery. Clinical decisions remain with the
responsible clinicians.

## 5. Smart Department Routing Engine

This should be a central HIMS capability.

**Definition:** Automatically routes a patient-related service, clinical
order, or operational task to the responsible department based on the
requested service, hospital configuration, workflow rules, and priority.

It must create a trackable work item, not merely send a notification.

### Suggested work-item fields

-   Work Item ID.
-   Patient ID.
-   Visit ID and Encounter ID, when applicable.
-   Requesting staff member/doctor.
-   Source department.
-   Destination department.
-   Service/task type.
-   Priority.
-   Required documents.
-   Due date or target time.
-   Assigned person/team.
-   Status.
-   Completion result.
-   Rejection/cancellation reason.
-   Audit history.

### Example routing rules

**Clinical and diagnostic** - CBC → Laboratory/Haematology. - Blood
glucose → Laboratory/Biochemistry. - X-ray, CT, MRI → Radiology. - ECG →
Cardiology/Cardiac Diagnostics. - Echo → Cardiology. - Endoscopy →
Gastroenterology/Endoscopy. - Dialysis → Dialysis Unit. - Physiotherapy
→ Physiotherapy. - Blood transfusion → Blood Bank/Transfusion Unit. -
Eye examination → Ophthalmology. - Dental treatment → Dental. -
Neurological assessment → Neurology.

**Financial and administrative** - Insurance details → Insurance/TPA. -
Eligibility check → Insurance Verification. - Preauthorization →
Insurance Authorization. - Claim → Insurance Claims. - Payment →
Accounts/Finance. - Refund → Billing/Finance Approval. - Outstanding
bill → Billing/Collections. - Corporate patient → Corporate/Insurance
Desk. - Medical certificate → MRD/authorized doctor. - Medical-record
correction → MRD/authorized approver.

**Surgery and inpatient** - Surgery recommendation → Surgical
Department. - OT booking → OT. - Anaesthesia assessment →
Anaesthesiology. - Pre-op clearance → Pre-operative Assessment. - ICU
request → ICU/Critical Care. - Admission → Admission Department. - Bed
allocation → Bed Management. - Nursing care → Nursing. - Discharge →
Discharge Department. - Bed cleaning → Housekeeping. - Sterilization →
CSSD. - Surgical materials → Inventory/Procurement.

**Emergency and specialist care** - Emergency arrival →
Emergency/Casualty. - Intensive care → ICU. - Newborn special care →
NICU. - Child intensive care → PICU. - Cardiac emergency → Emergency
plus Cardiology. - Ambulance → Ambulance/Transport. - Blood products →
Blood Bank. - Isolation → Infection Control/assigned unit. - Palliative
care → Palliative Care. - Home treatment → Home Healthcare.

Some workflows must create multiple linked work items. For example, an
OT booking may trigger pre-op assessment, anaesthesia, insurance
preauthorization, inventory, blood-bank, and bed-planning tasks where
applicable.

### Routing lifecycle

Request created → service identified → department/service mapping
checked → routing rules applied → work item(s) created → department
queue notified → accepted → in progress → completed or rejected with
reason → patient timeline/requesting user updated.

### Department versus service

-   Department = organizational unit.
-   Service = activity provided by the hospital.
-   One department can provide many services.
-   A service may involve more than one department.

Recommended master data: - Department Master. - Service Master. -
Service-to-Department Mapping. - Service Tariff Master. - Service Order
Workflow. - Routing Rules and Priority Rules.

All mappings should be configurable per hospital/branch.

## 6. Suggested HIMS modules (45)

1.  Patient Registration Management
2.  Appointment Management
3.  OPD Management
4.  IPD Management
5.  Emergency/Casualty Management
6.  Patient Discharge and Transfer Management
7.  EMR/EHR Management
8.  Doctor Management
9.  Nursing Management
10. ICU/Critical Care Management
11. Operation Theatre Management
12. Laboratory Information System (LIS)
13. Radiology Information System (RIS)/PACS
14. Blood Bank Management
15. Dialysis Management
16. Rehabilitation/Physiotherapy Management
17. Hospital Billing Management
18. Insurance/TPA Management
19. Accounts and Finance Management
20. Revenue Cycle Management
21. Pharmacy Management
22. Inventory and Store Management
23. Purchase and Procurement Management
24. Housekeeping, Laundry and Linen Management
25. Diet and Kitchen Management
26. Ambulance and Transport Management
27. Human Resource Management
28. Medical Records Department (MRD)
29. Quality Management and Infection Control
30. Hospital Administration and Facility Management
31. Patient Portal
32. Telemedicine
33. CRM/Patient Relationship Management
34. Patient Feedback and Complaint Management
35. Queue and Token Management
36. Medical Equipment Integration
37. Biomedical Engineering Management
38. CSSD Management
39. Clinical Research Management
40. Medical Education Management
41. Mortuary Management
42. Legal and Medico-Legal Case Management
43. Corporate Health Management
44. Home Healthcare Management
45. AI and Clinical Intelligence

This is a proposed catalogue, not a universal standard. Actual scope
should be configurable for the hospital.

## 7. Suggested department catalogue (100)

### Medical departments (1--20)

1.  General Medicine
2.  Cardiology
3.  Neurology
4.  Dermatology
5.  Paediatrics
6.  Obstetrics and Gynaecology
7.  ENT
8.  Ophthalmology
9.  Pulmonology
10. Gastroenterology
11. Nephrology
12. Endocrinology
13. Rheumatology
14. Psychiatry
15. Oncology
16. Infectious Diseases
17. Geriatrics
18. Allergy and Immunology
19. General Practice
20. Critical Care Medicine

### Surgical departments (21--34)

21. General Surgery
22. Neurosurgery
23. Cardiothoracic Surgery
24. Orthopaedics
25. Urology
26. Plastic and Reconstructive Surgery
27. Vascular Surgery
28. Paediatric Surgery
29. Surgical Oncology
30. Gastrointestinal Surgery
31. Spine Surgery
32. Bariatric Surgery
33. Oral and Maxillofacial Surgery
34. Dental Surgery

### Diagnostic departments (35--45)

35. Pathology
36. Biochemistry
37. Haematology
38. Microbiology
39. Histopathology
40. Cytology
41. Radiology
42. Nuclear Medicine
43. Cardiac Diagnostics
44. Pulmonary Diagnostics
45. Endoscopy

### Critical care and treatment (46--59)

46. Emergency and Casualty
47. ICU
48. NICU
49. PICU
50. CCU
51. HDU
52. Dialysis Unit
53. Chemotherapy Unit
54. Radiotherapy Unit
55. Blood Transfusion Unit
56. Anaesthesiology
57. Pain Management
58. Physiotherapy and Rehabilitation
59. Labour and Delivery Unit

### Support and administration (60--80)

60. Pharmacy
61. Nursing
62. MRD
63. Blood Bank
64. CSSD/Sterilization
65. Dietary and Nutrition
66. Housekeeping
67. Laundry and Linen
68. Biomedical Engineering
69. HR
70. Finance and Accounts
71. Purchase and Procurement
72. Stores and Inventory
73. Quality and NABH
74. IT
75. Security
76. Ambulance and Transport
77. Mortuary
78. Medical Social Work
79. Patient Relations
80. Facility Management

### Specialized departments (81--100)

81. Fertility and IVF
82. Neonatology
83. Sleep Medicine
84. Genetics
85. Transplant Medicine
86. Transplant Surgery
87. Sports Medicine
88. Occupational Therapy
89. Speech and Language Therapy
90. Audiology
91. Emergency Medical Services
92. Preventive and Community Medicine
93. Palliative Care
94. Wound Care
95. Dental and Oral Medicine
96. Occupational Health
97. Vaccination and Immunization
98. Medical Research
99. Health Checkup Centre
100. Home Care Services

Some entries overlap or may be units rather than independent
departments. Normalize the catalogue for the target hospital rather than
enabling every item by default.

## 8. Security, privacy, and record sharing

Do not describe the entire HIMS as end-to-end encrypted unless the
server truly cannot decrypt the protected information.

True end-to-end encryption means only the endpoints hold the decryption
keys. A typical HIMS server needs to process clinical records for
search, orders, reporting, billing, history, and integrations.
Therefore, a practical HIMS commonly uses:

-   TLS/HTTPS for data in transit.
-   Encryption at rest for databases, documents, and backups.
-   Strong key management and rotation.
-   Role-based access control plus patient/encounter/relationship-based
    authorization.
-   MFA and secure session management.
-   Patient consent and referral-based sharing controls.
-   Emergency break-glass access with reason, logging, and review.
-   Detailed audit logs for sensitive views, downloads, edits, exports,
    and sharing.
-   Secure, time-limited document links.
-   Immutable signed clinical records with amendment history.
-   Selective end-to-end encryption for private messaging channels where
    compatible with the workflow.

For Indian deployment, review the applicable Digital Personal Data
Protection (DPDP) Act/rules, ABDM consent and interoperability
requirements, and relevant NABH standards. Obtain qualified legal,
security, and clinical governance review before production.

## 9. Patient portal

Provide a separate authenticated patient experience with sections such
as: - My Profile. - My Visits. - My Doctors. - My Prescriptions. - My
Reports. - My Referrals. - My Appointments. - My Admission. - My
Bills. - My Insurance. - My Documents. - My Consent.

Patients should be able to view or download authorized signed
prescriptions, approved reports, referral information, appointments, and
bills. Show doctor, department, date, and status. Apply consent and
access policy to every record.

## 10. Suggested data model

Potential core entities: - `patients` - `patient_identifiers` -
`visits` - `appointments` - `encounters` - `clinical_notes` -
`observations` - `diagnoses` - `service_orders` - `specimens` -
`test_results` - `diagnostic_reports` - `prescriptions` -
`medication_dispenses` - `admissions` - `bed_assignments` -
`nursing_notes` - `invoices` - `payments` - `documents` - `referrals` -
`referral_documents` - `consent_records` - `access_permissions` -
`audit_logs` - `departments` - `services` -
`service_department_mappings` - `work_items` - `routing_rules`

Relationships: - Patient has many visits. - Patient has many
appointments. - Visit has many encounters. - Encounter has clinical
notes, observations, diagnoses, service orders, and prescriptions. -
Service order can create specimens, results, and diagnostic reports. -
Prescription has one or more dispensing records. - Visit may lead to an
admission. - Admission has bed assignments and nursing notes. - Invoice
has payments. - Patient and visit can own/link documents. - Referral
links referring and receiving clinicians/departments and selected shared
records. - Work items link the source request to the destination
department and its completion.

Use shared identifiers such as `patient_id`, `visit_id`, `encounter_id`,
`department_id`, `location_id`, and `provider_id` where appropriate.

FHIR R4 can be considered as an interoperability reference, but it does
not replace the hospital's business rules or internal data model.

## 11. Suggested screen designs / visual references

These are the main screens to design as UI references or mockups:

1.  **Main HIMS Dashboard:** patient statistics, OPD/IPD, emergency,
    appointments, department queues, pending work, and revenue
    indicators.
2.  **Patient Registration:** patient search, duplicate warning,
    demographic form, permanent Patient ID, visit creation.
3.  **Patient Profile:** patient identity, timeline, visits, encounters,
    allergies, history, prescriptions, reports, referrals, documents,
    and consent.
4.  **Doctor Consultation:** patient summary, vitals, history,
    diagnosis, notes, prescription, test orders, referral, and admission
    request.
5.  **Doctor Referral:** referring doctor, receiving doctor/department,
    reason, priority, selected records, referral status, and audit
    history.
6.  **Laboratory Worklist:** orders, sample/barcode, collection,
    processing, verification, rejected samples, and reports.
7.  **Radiology Worklist:** imaging orders, scheduling, modality/work
    status, images, radiologist report, and approval.
8.  **Insurance/TPA:** policy, eligibility, preauthorization, supporting
    documents, claim status, queries, and settlement.
9.  **OT Management:** OT rooms, surgery schedule, surgeon,
    anaesthetist, pre-op checks, checklist, recovery, and status.
10. **Pharmacy/Inventory:** prescription queue, dispensing, batches,
    expiry, stock, reorder alerts, and medication history.
11. **IPD/Bed Management:** wards, bed states, admissions, transfers,
    occupancy, discharge, and cleaning status.
12. **Department Work Queue:** incoming tasks, priority, patient/visit,
    assigned person, due time, status, rejection reason, and completion.
13. **Patient Mobile Portal:** appointments, prescriptions, reports,
    referrals, bills, admission information, and consent.
14. **Master Configuration:** departments, services,
    service-to-department mapping, tariffs, routing rules, roles, and
    locations.
15. **End-to-End Workflow Diagram:** registration → OPD/IPD → doctor →
    lab/radiology/pharmacy/insurance/OT/billing → patient portal.

Use realistic but fictional patient data in mockups. Do not expose real
patient identifiers or medical details.

## 12. Development roadmap (for later, not a coding prompt)

### Phase 1 --- Foundation

-   Hospital/branch/location setup.
-   Department and service masters.
-   Users, roles, permissions.
-   Patient registration and duplicate search.
-   Appointments, walk-ins, queues.
-   Visits and encounters.

### Phase 2 --- Core clinical workflows

-   Doctor dashboard.
-   Nursing and vitals.
-   EMR, diagnoses, notes.
-   Prescriptions.
-   Lab orders, results, and reports.
-   Radiology orders and reports.

### Phase 3 --- Pharmacy and finance

-   Pharmacy and dispensing.
-   Inventory and batches.
-   Billing, payments, tariffs.
-   Insurance/TPA.
-   Accounts, refunds, and claims.

### Phase 4 --- Inpatient and surgery

-   Admission and discharge.
-   Wards and beds.
-   Nursing care.
-   OT and anaesthesia.
-   Inpatient pharmacy and billing.
-   Discharge summary.

### Phase 5 --- Hospital operations

-   HR.
-   Procurement and stores.
-   Housekeeping, laundry, and linen.
-   Diet and kitchen.
-   CSSD.
-   Biomedical engineering.
-   Quality and infection control.

### Phase 6 --- Patient-facing and advanced capabilities

-   Patient portal.
-   Telemedicine.
-   ABDM/interoperability.
-   Analytics and AI.
-   Medical equipment and external integrations.

## 13. Essential end-to-end test scenarios

1.  New patient → OPD → Lab → Pharmacy → Billing.
2.  Existing patient → follow-up consultation.
3.  OPD → referral to another department → receiving doctor creates a
    separate encounter.
4.  OPD → admission → bed allocation.
5.  IPD → OT → recovery → ward/ICU → discharge.
6.  Lab order → sample rejection → recollection → approved report.
7.  Prescription → partial dispensing → inventory update.
8.  Insurance eligibility → preauthorization → claim → settlement.
9.  Service cancellation → authorized refund.
10. Emergency arrival → emergency care → registration details completed.
11. Referral access → receiving doctor sees only authorized records.
12. Unauthorized user attempts to view a restricted record → access
    denied and logged.
13. Break-glass access → justification captured and reviewed.
14. Patient portal → patient sees only their own authorized records.
15. Department routing → task accepted, completed, rejected, and visible
    in the patient timeline.

## 14. Instructions for the next ChatGPT

Continue from this handoff. Do not ask the user to repeat the
requirements already documented here.

The user prefers clear, practical English, detailed real-world examples,
and step-by-step explanations. They want to understand the system before
implementation.

**Do not create a development prompt yet.** First help the user complete
the HIMS design and research.

Recommended next steps: 1. Turn the module catalogue into a clear
module-to-department responsibility matrix. 2. Build a complete
department-routing matrix showing trigger, source, destination, work
item, owner, status, and result. 3. Design the patient journey as
connected workflows, including exceptions and cancellations. 4. Define
screen-by-screen requirements and navigation. 5. Review security,
consent, audit, and patient/doctor access scenarios. 6. Only when the
user asks, convert the approved design into implementation prompts or
technical specifications.

When suggesting images, explain what each screen should contain.
Generate an image only if the user explicitly asks for a generated
mockup/image.
