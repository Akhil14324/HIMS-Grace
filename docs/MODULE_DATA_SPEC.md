# Module data specification

**Status: draft for the project owner's check. Started 2026-12-26. Nothing here approves or builds anything.**

What each screen holds, where it is saved, and where it goes next. Compared with the code on `main`
(`ecd8895`), [HANDOFF.md](HANDOFF.md) (the older system) and the proposed
[WAVE_1_DATA_MODEL.md](WAVE_1_DATA_MODEL.md).

| Part | State |
| --- | --- |
| 1. Patient registration | **Written, waiting for the owner's check** |
| 2. Doctor's screen | **Written, waiting for the owner's check** |
| OP counter and billing, laboratory, radiology, pharmacy, stores, admission and beds, nursing, theatre, discharge, reports | Not written. They follow once parts 1 and 2 are agreed |

## How to read it

| Mark | Meaning |
| --- | --- |
| **Built** | The column exists and a screen fills it today |
| **No screen** | The column exists but no screen fills it |
| **New** | Neither exists. Table and column names are proposals |
| **Wave 1** | In the proposed Wave 1 tables. Not approved, not built |
| Q-R1, Q-D1 | An open question, listed at the end of its part |

- Built columns are named as in the database (`patient."givenName"`). "Required" is what the server enforces now,
  or a proposal when the field is new.
- "Appears next" means the other screen reads the same row. Nothing is copied, so nothing is typed twice.
- Every save also writes `audit_log` (IDs and field names, never what was typed) in the same transaction.
- Fields of the older system come from HANDOFF.md, which was read from the video picture only. The spoken commentary
  has not been checked, so a field or rule that was only said aloud will be missing here.

---

# Part 1. Patient registration

## 1.1 Screens

| Screen | Address | State |
| --- | --- | --- |
| Header search (Ctrl K) | every page | Built |
| Patient directory | `/patients` | Built |
| Register patient | `/patients/new` | Built; fields and the next step are missing |
| Patient record, Overview tab | `/patients/[id]` | Built |
| Appointments, Visits, Service requests tabs | `/patients/[id]?tab=…` | Built |
| ID card and acknowledgement print | `/print/patients/[id]/card`, `…/acknowledgement` | Built |
| Merge requests | `/patients/merges` | Built |
| Bills and Documents tabs | `/patients/[id]?tab=…` | New. Bills belong to the billing part; documents wait for decision D16 (where files are kept) |

## 1.2 Register patient: fields

Reception enters all of these. No other role can register today.

### The patient

| Field | Type | Required | Saved in | State | Appears next without retyping |
| --- | --- | --- | --- | --- | --- |
| Temporary record | yes/no | No | `patient.status` = `TEMPORARY` | Built | A notice on the record until it is completed. Printing is refused |
| Title | choice | Q-R1 | `patient.title` | New | Card, prescription, bill, reports |
| Given name | text, 120 | **Yes** ("Unknown" if temporary) | `patient."givenName"` | Built | Header, queue, encounter, requests, prints; later every department |
| Family name | text, 120 | No | `patient."familyName"` | Built | Same |
| Sex | female, male, other, unknown | **Yes** | `patient.sex` | Built | Record; later the normal ranges in laboratory |
| Date of birth | date | **One of the two** | `patient."dateOfBirth"` | Built | Age everywhere; the guardian rule; duplicate check |
| Age in years | whole number, 0–120 | **One of the two** | Turned into `patient."dateOfBirth"`, with `"dobEstimated"` = true | Built | Shown as "(estimated)". Months or days for a baby cannot be entered (Q-R2) |
| Mobile | 10–15 digits; +91 removed | **Yes, or a reason** | `patient.mobile` | Built | Search, duplicate check; later messages |
| Why there is no mobile | text, 200 | Only without a mobile | `patient."noMobileReason"` | Built | Record |
| Email | email, 200 | No | `patient.email` | Built | Record |
| Address line | text, 200 | No | `patient."addressLine"` | Built | Record; later bill and discharge summary |
| Village | text, 80 | Q-R3 | `patient.village` | New | Same |
| Mandal | text, 80 | Q-R3 | `patient.mandal` | New | Same |
| District | text, 80 | Q-R3 | `patient.district` | New | Same; reports by area |
| City | text, 80 | No | `patient.city` | Built | Same. May overlap with village (Q-R3) |
| State | text, 80 | No | `patient.state` | Built | Same |
| Postal code | text, 12 | No | `patient."postalCode"` | Built | Same |
| Preferred language | choice | No | `patient."preferredLanguage"` | New | Later, prescriptions in Indian languages (blueprint B5) |
| Other ID: kind | ABHA, other hospital's number, other | No | `patient_identifier.type` | Built | Record; duplicate check |
| Other ID: number | text, 60 | With the kind | `patient_identifier.value` | Built | Same. Issuer has a column (`issuer`) but no screen |

Aadhaar is not collected (decision D7).

### Guardian or relative

| Field | Type | Required | Saved in | State | Appears next |
| --- | --- | --- | --- | --- | --- |
| Name | text, 120 | **Under 18** | `patient_contact.name` | Built | Contacts; consent form's "answered by"; later the attendant on admission |
| Relationship | text, 60 | With the name | `patient_contact.relationship` | Built | Same. Free text today; a list would avoid "Father", "father", "F/O" |
| Phone | 10–15 digits | With the name | `patient_contact.phone` | Built | Same. The database refuses an empty phone (Q-R4) |

### Filled in by the system

| Value | Saved in | State |
| --- | --- | --- |
| Patient ID, such as `HSP-000205` | `patient.uhid`, from `patient_uhid_seq` | Built. Never edited or reused |
| Branch, who and when | `patient."registeredBranchId"`, `"createdById"`, `"createdAt"` | Built |
| Press-once key | `patient."requestKey"`, unique | New. See gap G3 |

## 1.3 Patient record: fields added after registration

| Card | Field | Type | Required | Who enters it | Saved in | State | Appears next |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Details | Any field of 1.2 | – | A reason is required | Reception, Nurse | `patient`; old values in `patient_history` | Built | Everywhere at once |
| Consent | Answer | granted, declined, withdrawn, unavailable | **Yes** | Reception, Nurse | `patient_consent.status` | Built | Consent history |
| Consent | Answered by | patient or a guardian on file | Unless unavailable | same | `patient_consent."givenBy"`, `"contactId"` | Built | same |
| Consent | Note | text, 300 | If unavailable | same | `patient_consent.note` | Built | same |
| Contacts | Name, relationship, phone, guardian | as 1.2 | **Yes** | Reception, Nurse | `patient_contact` | Built. Cannot be corrected or switched off (G4) | Consent; admission |
| Allergies | Allergic to | text, 120 | **Yes** | Reception, Nurse, Doctor | `patient_allergy.substance` | Built | Doctor's screen, pharmacist |
| Allergies | Reaction; severity | text, 200; mild, moderate, severe | No | same | `patient_allergy.reaction`, `.severity` | Built | same |
| Allergies | No known allergies | button | – | same | `patient."allergyStatus"` | Built | same |
| History | Condition | text, 300 | **Yes** | same | `patient_condition.description` | Built | Doctor's screen |
| History | Since when | date | No | same | `patient_condition."sinceDate"` | No screen | same |
| Insurance | Insurer | text, 120 | **Yes** | Reception, Insurance | `patient_coverage."payerName"` | Built. Free text; must become a choice from Wave 1 `payer` (G1) | Routing step "if insured"; later the price list and the bill |
| Insurance | TPA; policy number | text | No; **Yes** | same | `patient_coverage."tpaName"`, `"policyNumber"` | Built | Later the bill and claim |
| Insurance | Relationship to holder | text, 60 | **Yes** | same | `patient_coverage."relationshipToHolder"` | Built | same |
| Insurance | Valid until | date | No | same | `patient_coverage."validTo"` | Built | Decides whether cover is in force |
| Insurance | Valid from; member ID | date; text | No | same | `patient_coverage."validFrom"`, `"memberId"` | No screen | same |
| Insurance | Reference letter number and date; employee name and number | text, date | Q-R5 | same | new columns on `patient_coverage` | New | OP counter, admission, final bill |
| Status | Deceased, inactive | choice | – | Q-R6 | `patient.status` | No screen, though the code already refuses visits for both | Blocks booking and check-in |
| Merge | Patient ID to keep; reason | text, 20; 500 | **Yes** | Reception, Doctor | `patient_merge` | Built | Merge requests, for a Hospital Admin |

VIP, confidential and referral were on the older system's **OP Consultation** screen, not on registration. They will be
in the OP counter part. Whether VIP and confidential belong to the patient or to one visit is Q-R7.

## 1.4 What each click does

| Click | What happens | State |
| --- | --- | --- |
| Type in the header search | After 3 letters and a 0.4 s pause, up to 20 names with IDs. Choosing one opens the record | Built |
| Search, Previous, Next (directory) | 20 patients a page, newest first | Built |
| Register patient | Looks for the same ID number, the same mobile, or a similar name and age. If none, creates the patient, guardian and identifier together and opens the record | Built |
| Register anyway | Appears when a likely match is found. Needs a reason of 10 letters or more, kept in `patient_history`. Refused when the ID number is already in use | Built |
| A name in the duplicate list | Opens that record. What was typed is lost | Built; should open beside the form |
| **Register and check in** | Registers, then opens the check-in with this patient chosen. Later the OP counter, with payer and fee | New. Today: open the Appointments tab, then Walk-in, then choose the department |
| Save changes | Saves with a reason. If someone else saved first, it refuses and asks to reload | Built |
| Record, Add contact, Record allergy, No known allergies, Record condition, Add policy, Add identifier | Each adds one row and refreshes the patient pages | Built |
| Verify, Entered in error | Confirms an allergy or condition, or withdraws it. Nothing is deleted | Built |
| End policy | Switches the policy off | Built |
| Request merge; Approve, Reject, Reverse | A second person decides. Records are linked, not rewritten | Built |
| Print ID card, Print acknowledgement | Opens the print page. Only an audit entry is written; Wave 1 `printed_document` would add copy numbers and "Duplicate" | Built |

## 1.5 Who can see and change it

R read, C create, U update, A approve. From `src/modules/access/catalogue.ts`; hospital management has not confirmed it (D5).

| Role | Details, contacts, consent | Allergies and history | Insurance | Merge |
| --- | --- | --- | --- | --- |
| Receptionist | RCU | C, cannot read them back | RCU | C |
| Nurse | RU, patients under care | RCU and A | – | – |
| Doctor | R, patients under care | RCU and A | R | C |
| Pharmacist | R, patients with work for the pharmacy | R | – | – |
| Laboratory, Radiology, Department Manager | R, patients with work for the department | – | – | – |
| Billing Executive | R | – | R | – |
| Insurance Executive | R | – | RCU | – |
| Hospital Admin | R | – | R | R and A |
| Super Admin, Clinical Reviewer | – | – | – | – |
| Cashier, Billing Head, Store Keeper (Wave 1) | **Not stated in the Wave 1 file** (G2) | – | – | – |

Everyone who can open the record sees the allergy **status** ("recorded", "none known", "not asked"), not the entries.

## 1.6 Speed

Targets are server time for 95 of 100 requests, from the blueprint. "Measured" is explained in 1.7.

| Action | Target | Measured now | Loads first | Loads only on click |
| --- | --- | --- | --- | --- |
| Find a patient | 0.3 s | **0.28–0.45 s: misses** | Name and Patient ID | The record |
| Open the directory | 0.5 s | 0.07 s for the list, plus 0.19 s for the branch filter | First 20 | Next page. The branch filter should load when opened |
| Open the registration form | 0.5 s | Not measured. The form needs no patient query | Whole form | Guardian (opens by itself under 18), other ID, address |
| Save a registration | 0.5 s | Duplicate check alone: 0.04 s | – | – |
| Open a patient record | 0.5 s | Not timed as a page. **15 or 16 database queries, nearly all one after another** | Name, age, sex, ID, allergy status, payer, balance | Consent, contacts, insurance, change history, merge. Today all of them load at once |

## 1.7 How the speed was measured

On 2026-12-26, in a cloud container with PostgreSQL 16 (the project uses 18), one user, database on the same machine.
The project's own query functions ran 30 times each against 200,000 made-up patients added to the demo data. The
figures are the middle and 95th-percentile times. The database was then deleted. **Not** measured: 150 people working
at once, a database on another machine, page drawing, or the hosted site.

- **Search reads the whole patient table every time**, even for an exact Patient ID or mobile (0.29 s in the middle, up
  to 0.45 s). The name index is built on given and family name joined together, but the search tests them separately,
  so PostgreSQL cannot use it. A plain SQL name search written to match the index took 2 ms. Fix this before Wave 1
  counters rely on search.
- **Queries one after another** are cheap beside the database and slow away from it: a record waits for that distance
  about 15 times.

## 1.8 Gaps found

| # | Gap | Where |
| --- | --- | --- |
| G1 | `patient_coverage` holds a typed insurer name. Wave 1 adds `payer`, but does not say `patient_coverage` gets a link to it. Without `"payerId"` the counter must choose the payer again. The older system's letter and employee details have no place either | **Missing from Wave 1** |
| G2 | Cashier, Billing Head and Store Keeper have no stated access to patients, visits or insurance. A Cashier could take money but not find the patient | **Missing from Wave 1** |
| G3 | The blueprint says every create carries a press-once key. Registration has none. The duplicate check catches a repeat for a normal patient, but is skipped for a **temporary** one, so a repeat after a dropped connection can create two | Code |
| G4 | A wrong guardian or phone cannot be corrected or switched off. `patient_contact` has no active flag and there is no such action | Code and table |
| G5 | No referring doctor or hospital list exists, in the code or in Wave 1. HANDOFF step 1 includes it | **Missing from Wave 1** |
| G6 | Village, mandal, district, title and preferred language have no columns | Table |
| G7 | Reception is not asked about allergies, insurance or consent while registering. All three are on the next page and easy to miss | Screen |

## 1.9 Questions for the owner

"Suggested" is a proposal only. Nothing will be built on it until you answer.

| # | Question | Suggested |
| --- | --- | --- |
| Q-R1 | Is title needed, is it required, and which titles? | Optional, from a list you give |
| Q-R2 | Must a baby's age be entered in months or days? | Yes, below 2 years |
| Q-R3 | Which address fields are required? Do village and city both stay? Is there an official list of villages and mandals to choose from? | District and state required; one field, "Village or town" |
| Q-R4 | Should a guardian or relative be recorded for every adult ("son of", "wife of")? May the phone be left empty then? | Name and relationship optional for adults, with no phone needed; under 18 stays as now |
| Q-R5 | For company and scheme patients, which letter and employee details are required? | Letter number and date required for company patients |
| Q-R6 | Who may mark a patient deceased or inactive, and can it be undone? | Not guessed |
| Q-R7 | Are VIP and confidential marks for the patient or for one visit? What exactly do they hide, and from whom? | Not guessed |
| Q-R8 | Should allergies, insurance and consent be asked on the registration screen? | Yes, as three short optional sections, never blocking the save |

---

# Part 2. Doctor's screen

## 2.1 What exists and what is missing

**Built:** queue and tokens, start, complete, take over and cancel an encounter, asking for a service, allergies and
conditions (on the patient record), status history.

**Not built, and no tables exist:** vitals, notes, examination, diagnosis, prescription, follow-up date, prescription
print, copy last visit. Wave 1 does not contain them and should not: they are Wave 2A in the blueprint. Section 2.11
lists what Wave 1 must still provide for them.

| Screen | Address | State |
| --- | --- | --- |
| My patients today | `/opd` | Built as a plain list: no token, no waiting time |
| Consultation | `/opd/encounters/[id]` | Built for status and service requests only |
| Visit | `/opd/visits/[id]` | Built |
| Prescription print | `/print/encounters/[id]/prescription` | New |

Proposal: **one consultation page**. A fixed header; the note in the middle; allergies, history and earlier visits
beside it. Today the doctor moves between My Work, OPD, Queue, the encounter and the patient record.

## 2.2 My patients today

| Shown | Read from | State |
| --- | --- | --- |
| Token | `queue_entry."tokenPrefix"`, `"tokenNumber"` | Exists. Shown on Queue, not on this list |
| Name, Patient ID, age, sex | `patient` | Name and ID built here |
| Waiting, called, in consultation, completed | `queue_entry.status`, `encounter.status` | Exists |
| Arrived; minutes waited | `queue_entry."createdAt"`, `"completedAt"` | Exists. Shown on Queue |
| Priority | `queue_entry.priority` | Exists. Shown on Queue |
| Reason for coming | `appointment.reason` | Exists. Bookings only: a walk-in has no reason field (Q-D1) |
| First visit or follow-up | `encounter."consultationKind"` | New. Also decides the fee (G9) |
| Vitals taken | `vital_reading` exists for the encounter | New |
| Results ready | an authorised result for this doctor's order | New, with laboratory and radiology |

| Click | What happens | State |
| --- | --- | --- |
| Call next, Call, Recall, Hold, Back to waiting | Changes `queue_entry.status`; the waiting-room display shows the token | Built, on Queue |
| Start consultation | Encounter "in progress", doctor recorded, queue place "in consultation", appointment moved, all together | Built |
| A patient | Opens the consultation page | Built |
| Take over | Moves a colleague's encounter to this doctor, with a reason | Built |

## 2.3 Consultation header

Nothing here is typed. All of it is read, and must stay on screen while the doctor works.

| Shown | Read from | State |
| --- | --- | --- |
| Name, age, sex, Patient ID | `patient` | Built (no age or sex on this page) |
| Allergies, in words and marked | `patient_allergy`, `patient."allergyStatus"` | Exists on the patient record; **missing from the consultation page** |
| Token, visit number, type, department | `queue_entry`, `visit`, `encounter` | Built, except the token |
| Payer | `patient_coverage`, later Wave 1 `patient_account` | Wave 1 |
| Balance due | worked out from Wave 1 `charge` and `payment` | Wave 1. Should a doctor see it? (Q-D2) |

## 2.4 Vitals

A nurse or the doctor enters them. One row per reading, so a repeat does not replace the first.

| Field | Type | Required | Saved in (all new) | Appears next |
| --- | --- | --- | --- | --- |
| Oxygen saturation (SpO2) | %, 0–100 | Q-D3 | `vital_reading.spo2` | Header, prescription print, next visit's trend; later the ward chart |
| Weight | kg, 1 decimal | Q-D3 | `vital_reading."weightKg"` | Same; dose checks for children |
| Blood pressure, pulse, temperature, breathing rate, height | numbers | Q-D3 | `vital_reading.systolic`, `.diastolic`, `.pulse`, `."temperatureC"`, `."respiratoryRate"`, `."heightCm"` | Same. **Assumed:** HANDOFF.md names only SpO2 and weight ("including"); check video 130323 at 12:16 |
| Taken by, time | automatic | – | `vital_reading."recordedById"`, `"recordedAt"` | History |
| Entered in error | reason | When withdrawing | `vital_reading.status`, `.reason` | Hidden from the current values, kept in history |

## 2.5 The note

Only the doctor of the encounter writes it. It follows the pattern already agreed in
[PHASE_2_DATA_MODEL.md](PHASE_2_DATA_MODEL.md) section 8: a draft can be edited; a signed version cannot be changed by
anyone; a correction is a new version with a reason. The same two tables can later hold theatre notes, discharge
summaries and radiology reports.

- `clinical_record` (new): patient, visit, encounter, type.
- `clinical_record_version` (new): record, number, draft or signed, content, who signed and when, reason for a correction.

| Field | Type | Required to complete | Saved in | State | Appears next |
| --- | --- | --- | --- | --- | --- |
| Chief complaint | text | Q-D4 | `clinical_record_version.content` | New | Visit history; copy last visit; discharge summary |
| Present illness | text | Q-D4 | same | New | same |
| General examination | text | No | same | New | same |
| Systemic examination | text | No | same | New | same |
| Treatment plan | text | No | same | New | same |
| Advice | text | No | same | New | Prescription print |
| Provisional diagnosis | one or more: text, code, order | Q-D4 | `encounter_diagnosis`, kind `PROVISIONAL` | New | Radiology and laboratory request, admission form, theatre note |
| Final diagnosis | one or more | Q-D4 | `encounter_diagnosis`, kind `FINAL` | New | Discharge summary, medical records, reports |
| ICD code | code | Q-D5 | `encounter_diagnosis."icdCode"` | New | Same |
| Follow-up date | date | No | `encounter."followUpOn"` | New | Prescription print; Reception's "to book" list, with doctor and patient filled in |

### History that belongs to the patient, not to one visit

Shown on every visit with who recorded it, and added to when needed. Never retyped.

| Field | Saved in | State |
| --- | --- | --- |
| Allergy history | `patient_allergy` | Built, on the patient record |
| Past history | `patient_condition` | Built, on the patient record |
| Surgical, family, social and drug history | `patient_condition` with a new `kind` column | New. Today they could only go in as an unlabelled condition |

## 2.6 Tests, scans and procedures

`service_request` stays the order (blueprint). The form exists: a list of services and a priority.

| Field | Type | Required | Saved in | State | Appears next |
| --- | --- | --- | --- | --- | --- |
| Test or service | choice from the catalogue | **Yes** | `service_request."serviceId"` | Built | Department queue, My Work, patient's Service requests tab; later the bill |
| Priority | routine, urgent, emergency | **Yes** | `service_request.priority` | Built | Order of the department's queue, due time |
| Reason or question for the department | text, 300 | Q-D6 | `service_request."clinicalNote"` | New | Laboratory and radiology screens |
| Quantity | whole number | No, 1 | `service_request.quantity` | New | The charge. Needed for services such as oxygen by the hour |
| Price for this payer | read only | – | Wave 1 `price` | Wave 1 | Doctors can read prices in the Wave 1 table. Show it? (Q-D2) |
| Status and result | read only | – | `work_item.status`, `.outcome`; later the signed result | Status built, result new | Doctor's screen, next visit |

What to change on the screen: add several tests in one go, search instead of one long list, and group by type. Today
the list holds every active service, including administrative ones such as insurance pre-authorisation.

## 2.7 Medicines (prescription)

A prescription is separate from what the pharmacy gives out. The pharmacist never changes it.

| Field | Type | Required | Saved in (all new) | Appears next |
| --- | --- | --- | --- | --- |
| Number, doctor, time | automatic | – | `prescription.number`, `"issuedById"`, `"issuedAt"` | Print, pharmacy |
| Status | draft, issued, replaced, cancelled | – | `prescription.status` | Pharmacy sees issued ones only |
| Medicine | choice from Wave 1 `item`, or typed (Q-D7) | **Yes** | `prescription_line."itemId"`, `"medicineName"` | Pharmacy sale, already filled in |
| Dose and unit | number and choice | **Yes** | `prescription_line."doseQuantity"`, `"doseUnit"` | Same; print |
| Morning, afternoon, evening, night | amount for each | At least one, or "when needed" | `prescription_line.morning`, `.afternoon`, `.evening`, `.night`, `"whenNeeded"` | Same; later the nurse's medicine chart |
| Days | whole number | **Yes**, unless "when needed" | `prescription_line.days` | Same |
| Route | choice | Q-D8 | `prescription_line.route` | Same |
| Food | before, after | No | `prescription_line."foodTiming"` | Same |
| Instructions | text, 200 | No | `prescription_line.instructions` | Same |
| Total quantity | worked out; can be changed | – | `prescription_line.quantity` | Pharmacy sale and stock |
| Changed or cancelled because | text, 300 | When replacing | `prescription.reason`, `"replacesId"` | History |

Timing, route and food are saved as choices, never only as text, so that they can be translated and charted later.

**Allergy warning.** Allergies are typed text, so the system cannot reliably match them to a medicine. Until allergies
are chosen from a list, the screen must show them beside the medicines and say that nothing is checked automatically
(Q-D9).

## 2.8 What each click does

| Click | What happens | State |
| --- | --- | --- |
| Start consultation | See 2.2 | Built |
| Save draft | Saves the note and medicines. Shows "Saved" with the time only after the database confirms. A second open tab is refused, not overwritten | New |
| Record vitals | Adds one `vital_reading` | New |
| Copy previous visit | Fills the **draft** from an earlier signed note. Each copied medicine is marked with its old date and must be accepted. Vitals are never copied. What else is copied is Q-D10 | New |
| Send tests | Creates the requests and their department tasks at once. Pressing twice sends once | Built for one service at a time |
| Cancel a test | Allowed until the department starts work, with a reason | Built. After billing it must also reverse the charge |
| Complete consultation | In one transaction: signs the note, issues the prescription, ends the encounter and the queue place, and, unless the doctor unticks it, the visit if nothing else is waiting. Then offers Print | Ending built; signing and issuing new |
| Print prescription | Opens the print page and records the copy in Wave 1 `printed_document`. A second copy prints "Duplicate" | New |
| Correct a signed note | Creates a new version with a reason. The old one stays readable | New (Q-D11) |
| An earlier visit | Opens it beside the current note, read only | New. Today it opens another page |
| Admit, Refer | Not part of this screen yet. Admission comes with beds; referral is in the original requirements but in no wave | New (Q-D12) |

## 2.9 Who can see and change it

"List and encounter" and "Tests" follow the code today. Vitals, note, prescription and everything for the Cashier are
proposals.

| Role | List and encounter | Vitals | Note, diagnosis | Tests | Prescription |
| --- | --- | --- | --- | --- | --- |
| Doctor of the encounter | RCU and A | RCU | RCU, signs | RCU | RCU, issues |
| Another doctor caring for the patient | R; takes over with a reason | R | R | R | R |
| Nurse in the department | R, cancel before it starts | RCU | R | Q-D13 | R |
| Radiologist | R, the encounter that raised the request | Q-D14 | Q-D14 | Their department's | – |
| Laboratory Technician | – | – | – | Their department's | – |
| Pharmacist | – | – | – | Their department's | R, issued only (G10) |
| Receptionist | Queue only | – | – | Requests they raised | Reprint? (Q-D14) |
| Cashier, Billing | Visit only | – | – | Item, price and status, never the note | Same |
| Hospital Admin, Super Admin | Visits (Hospital Admin only) | – | – | – | – |

- The existing `encounter` permissions fit the note without a new resource: "approve" already means the doctor who may run
  the encounter. A nurse holds "update", so the note must check "approve", or a nurse could edit it.
- `order`, `result` and `dispensing` are in the permission table but **no code uses them yet**. Requests are guarded by
  `work-item`, which nurses hold too. So a nurse can raise a test today, although the approved matrix gives nurses only
  "read" on orders.
- Under the current rule, a doctor caring for a patient can open that patient's encounters from **every** department and
  branch. Once notes exist, they become readable too (Q-D15).
- Access ends 30 days after the encounter closes (7 days if it never started). After that a doctor cannot open or
  correct their own old note without a new encounter; emergency access would open it to read only (Q-D11).

## 2.10 Speed

| Action | Target | Loads first | Loads only on click |
| --- | --- | --- | --- |
| Open today's list | 0.5 s | Tokens, names, status | Completed patients |
| Open a consultation | 0.5 s | Header, allergies, latest vitals, the draft, tests of this visit | Earlier visits (dates and diagnosis first, the note when opened), task history, status history, documents |
| Find a medicine or test | 0.3 s | First 20 matches, from the second letter | – |
| Save the draft, send tests, complete | 0.5 s | – | – |
| Result, vitals or new patient appears by itself | 2 s | – | Not possible yet: `outbox_event` is written but nothing reads it |

Counted now, on the setup in 1.7: the consultation page's three service calls make 30 database queries, plus 11 to work
out who the user is, before any note, vitals or medicine exists. Start, complete and every queue button also refresh
the whole application (`revalidatePath("/", "layout")`). Both must shrink before more is added to this page. No
0.5-second page target above has been tested.

## 2.11 Gaps found

| # | Gap | Where |
| --- | --- | --- |
| G8 | A Wave 1 `charge` is for a "service or item". A consultation is neither: its price is in `doctor_fee`. The charge needs a stated way to name the consultation, for example the encounter as its source and `doctor_fee` as its price | **Wave 1** |
| G9 | `doctor_fee` has first visit, follow-up, emergency and in-patient. Nothing on the visit or encounter says which one applies. The older system also chose a consultation type and a case type | **Wave 1**, and Q-D1 |
| G10 | A pharmacist opens a patient only through a task or encounter in the pharmacy. A prescription that is not a task would be invisible to them. Either issuing one creates a pharmacy task, or the access rule must include prescriptions | Design; decide with the pharmacy part |
| G11 | `item` has no strength (500 mg) or form (tablet, syrup, injection). A doctor cannot choose safely without them, and the total quantity cannot be worked out | **Wave 1** |
| G12 | `item` does not say which hospital it belongs to, while `payer`, `price_list` and `bed_type` do | **Wave 1**; confirm whether one shared list is intended |
| G13 | Only `payment` has a press-once key in Wave 1. `bill`, `credit_note`, `approval_request` and `admission` need one, and so will `prescription` | **Wave 1** |
| G14 | Investigation packages (one name, many tests) are in the older system and in no Wave 1 table. The blueprint has packages in Wave 3, so a doctor would order each test alone until then | Confirm the wave |
| G15 | A request whose only task is refused stays "Under way" (already known). Once tests are billed, that would leave the patient charged for refused work | Code; fix before billing tests |

## 2.12 Questions for the owner

| # | Question | Suggested |
| --- | --- | --- |
| Q-D1 | What consultation types and case types do you use, and which change the fee? Should a walk-in have a "reason for coming"? | Reason: yes, optional |
| Q-D2 | Should doctors see prices and the patient's balance? | Prices yes; balance no |
| Q-D3 | Which vitals are recorded, which are required, and must they be done before the doctor starts? May Reception enter them? | None required; nurse or doctor only |
| Q-D4 | What must be filled in before a consultation can be completed? | Not guessed |
| Q-D5 | Are ICD codes needed for out-patients, and which version? | Optional for out-patients |
| Q-D6 | Is a reason required for scans, tests or both? | Scans only |
| Q-D7 | May a doctor prescribe a medicine the hospital does not stock, by typing it? | Yes, marked "not stocked" |
| Q-D8 | Which routes, dose units and timings do you use? Is morning, afternoon, evening, night enough for "every 6 hours" or "once a week"? | Give us the hospital's list |
| Q-D9 | What must happen when a medicine matches an allergy: warn, ask for a reason, or block? | Not guessed. A senior doctor should decide |
| Q-D10 | Copy previous visit: which parts, and from the same doctor only or anyone in the department? | Not guessed |
| Q-D11 | Until when may a doctor correct a signed note or prescription? What happens if the medicine was already given? | Not guessed |
| Q-D12 | In which wave do referrals to another doctor belong? | With admission, 2D |
| Q-D13 | May nurses order tests, or only when a doctor has said so (and is the doctor's name recorded)? | Not guessed |
| Q-D14 | What may radiology read of the note: diagnosis only, or all of it? May Reception reprint a prescription? | Diagnosis and the reason for the scan; reprint yes |
| Q-D15 | Should notes of some departments (psychiatry, for example) be hidden from other doctors? | Not guessed |
| Q-D16 | Must the consultation fee be paid before the doctor can start, and a test be paid before the sample is taken? What about emergencies? | Not guessed. This decides how Wave 1 billing joins the queue |

---

# Wave 1 tables: what these two parts show is missing

| Table | Needed change | Gap |
| --- | --- | --- |
| `patient_coverage` (exists) | Link to `payer`; letter number and date; employee name and number | G1 |
| Permissions, section 6 | Patient, visit and insurance access for Cashier, Billing Head and Store Keeper | G2 |
| `referrer` | New list of referring doctors and hospitals, and a link from the visit | G5 |
| `charge` | How a consultation is named and priced from `doctor_fee` | G8 |
| `visit` or `encounter` | Which kind of consultation it was; `doctor_fee` kinds to match | G9 |
| `item` | Strength and form; which hospital | G11, G12 |
| `bill`, `credit_note`, `approval_request`, `admission` | Press-once key | G13 |
| `service_request` (exists) | Note for the department; quantity | 2.6 |

This list covers registration and the doctor's screen only. The remaining parts will add to it, so the Wave 1 tables
should not be approved from this list alone.
