# Module data specification

**Status: draft for the project owner's check. Started 2026-12-26. Nothing here approves or builds anything.**

What each screen holds, where it is saved, and where it goes next. Compared with the code on `main`
(`ecd8895`), [HANDOFF.md](HANDOFF.md) (the older system) and the proposed
[WAVE_1_DATA_MODEL.md](WAVE_1_DATA_MODEL.md).

| Part | What |
| --- | --- |
| A | Answers to the open questions, with sources |
| B | Administrator settings: everything that can be changed |
| 1, 2 | Patient registration; doctor's screen |
| 3 to 7 | OP counter and billing; laboratory; radiology; pharmacy; stores |
| 8 to 12 | Admission and beds; nursing; theatre; discharge; reports |
| End | What the Wave 1 tables are missing; three questions left |

All parts are written and wait for the owner's check.

## How to read it

| Mark | Meaning |
| --- | --- |
| **Built** | The column exists and a screen fills it today |
| **No screen** | The column exists but no screen fills it |
| **New** | Neither exists. Table and column names are proposals |
| **Wave 1** | In the proposed Wave 1 tables. Not approved, not built |
| Q-R1, Q-D1 | A question asked at first. Part A gives the starting answer |

- Built columns are named as in the database (`patient."givenName"`). "Required" is what the server enforces now,
  or a proposal when the field is new.
- "Appears next" means the other screen reads the same row. Nothing is copied, so nothing is typed twice.
- Every save also writes `audit_log` (IDs and field names, never what was typed) in the same transaction.
- Fields of the older system come from HANDOFF.md, which was read from the video picture only. The spoken commentary
  has not been checked, so a field or rule that was only said aloud will be missing here.

---

# Part A. Answers to the open questions

On 2026-12-26 the owner asked for these to be settled from NABH guidelines and how other hospital software works, and
for everything to be changeable by an administrator. So each answer below is a **starting value in a setting**, not a
fixed rule. None has been confirmed by a hospital. Where no source was found, it says **judgement**.

## A.1 Where the answers come from

| Tag | Source | How far to trust it |
| --- | --- | --- |
| **N** + code | NABH test cases for **hospital** software, 1st edition ([PDF](https://portal.nabh.co/images/Standards/Test%20Cases%20for%20NABH%20Digital%20Health%20Standard%20for%20HIS%20and%20EMR%20Systems.pdf)) | Read directly, for the parts used here |
| **NC** + code | NABH test cases for **clinic** software, September 2025 ([PDF](https://nabh-portal-live.s3.ap-south-1.amazonaws.com/wp-content/uploads/2025/11/03105333/Test-Case-for-NABH-Digital-Health-Standards-for-CMS1st-Edition.pdf)) | Read directly. Used only where the hospital tests say nothing |
| **H** + code | NABH hospital accreditation standards, 6th edition, January 2025 ([PDF](https://portal.nabh.co/images/Standards/NABH%20Hospital%20Accreditation%20Standard%206th%20Edition%20January%202025.pdf)) | Its numbered requirements read directly for the chapters used. The book says what a hospital must do; it leaves most limits to the hospital |
| **F** | Frappe Health, open-source hospital software, source code of 24 December 2026 ([repository](https://github.com/frappe/health)) | Read directly. Shows what another product does, not what is right |
| **W** | Other web pages, linked where used | Search extracts, not read in full |
| **O** | The older system, from [HANDOFF.md](HANDOFF.md) | From video only |

The hospital tests hold 171 requirements for a hospital system. Certification also needs the national health ID (ABDM)
approval and three hospitals already using the product, per NABH's
[brochure](https://nabh-portal-live.s3.ap-south-1.amazonaws.com/wp-content/uploads/2025/07/25081027/General-Information-Brochure_HIS-EMR-Standards.pdf),
so it is not a goal for the demonstration. A.6 lists what this plan leaves out.

## A.2 Registration

| # | Starting value | Source |
| --- | --- | --- |
| Q-R1 | Title is optional: Mr, Mrs, Ms, Master, Baby, Dr. The list can be edited | Judgement |
| Q-R2 | Age can be typed in years, months or days. Saved as an estimated date of birth | F: normal ranges use years, months or days |
| Q-R3 | An administrator chooses which fields are required. Start with today's rules (D7): address optional. "City" becomes "Village, town or city", so no separate village column. Add mandal and district | N AAC.1.a requires configurable required fields |
| Q-R4 | A relative is optional for adults, and the phone may be empty. Under 18 a guardian and phone stay required | O; judgement |
| Q-R5 | Each payer has a switch, "letter needed". When on, letter number and date are required | O; judgement |
| Q-R6 | A doctor caring for the patient marks a death, with date and time. A Hospital Admin can undo it, or mark a record inactive. A reason is always needed | Judgement |
| Q-R7 | VIP is a mark on the patient and hides nothing. Confidential is set on one visit: only the treating department and billing totals can see it; anyone else needs emergency access | Judgement |
| Q-R8 | Yes: three short optional sections that never block the save | N AAC.1.a |
| New | How the patient came: walk-in, referral, camp, website, app, call centre | NC AAC.1.c |
| New | Mobile checked by a one-time code. Off until an SMS service exists | N AAC.1.b |
| New | Patient ID format set by an administrator. Today `HSP-` is fixed in the code | N AAC.1.d |

## A.3 Doctor's screen

| # | Starting value | Source |
| --- | --- | --- |
| Q-D1 | Kinds that set the fee: first visit, follow-up, emergency. Case type: general, or medico-legal, which opens a police-case checklist. Walk-ins get an optional reason for coming | F; N COP.4.b |
| Q-D2 | Doctors see prices, not the balance | Judgement |
| Q-D3 | Temperature, pulse, breathing rate, blood pressure, SpO2, height, weight; BMI worked out. None required. Nurse or doctor only | F list, plus SpO2 from O; N COP.1.a asks for vital signs but names none |
| Q-D4 | A complaint and at least one diagnosis, provisional or final | NC COP.1.i lists both in the visit summary; H IMS.4.a |
| Q-D5 | The screen suggests a diagnosis code; choosing one is optional | N IMS.1.e accepts ICD-10, ICD-11 or SNOMED CT |
| Q-D6 | Reason required for scans, optional for tests | Judgement |
| Q-D7 | Yes, typed medicines are allowed and marked "not stocked". The generic name is always printed | W: doctors are told to prescribe [generic names](https://medicaldialogues.in/health-news/nmc/how-to-write-a-prescription-check-out-nmcs-prescription-guidelines-for-doctors-115831) |
| Q-D8 | Dose, unit, route and timing are required, with defaults from the medicine. Timings: morning/afternoon/evening/night, every so many hours, once a day, once a week, when needed | H MOM.5.d: name, route, strength, and frequency or time |
| Q-D9 | A medicine that must not be given: blocked. An allergy match or serious interaction: warning, and a reason is needed to go on. Lesser ones: shown only. **Off in a real hospital until a senior doctor has checked the rules** | N MOM.2.g: warn, offer another medicine, or go on with a reason. F blocks the worst level and is off until reviewed |
| Q-D10 | From the last signed note in the same department: diagnosis, medicines and advice. Never vitals or tests | Judgement |
| Q-D11 | The author may correct their own signed note at any time, as a new version with a reason. If the medicine was already given, the first prescription stays and a new one is written | Judgement; N AAC.4.i: a changed report is marked amended |
| Q-D12 | Referral moves up to wave 2A: to whom, reason, urgency, notes, chosen records, accepted by | N AAC.1.k |
| Q-D13 | A nurse may enter a test only with the ordering doctor's name. It shows on that doctor's list to confirm | Judgement |
| Q-D14 | Radiology sees the diagnosis and the reason. Reception may reprint, marked Duplicate | Judgement |
| Q-D15 | Solved by "confidential" on the visit (Q-R7) | Judgement |
| Q-D16 | Self-paying out-patients pay before the consultation and before the sample or scan. Emergencies, in-patients and credit payers do not. One switch for each step and branch | O bills first; F has "process request if paid" as a switch |

## A.4 Money, beds and the Wave 1 questions

| Question | Starting value | Source |
| --- | --- | --- |
| Wave 1, 1: payer percentages | Two settings: agreed discount, and the payer's share | Wave 1 file |
| Wave 1, 2: branch prices | One hospital price; a branch price wins if there is one | Wave 1 file |
| Wave 1, 3: bill numbers | Restart on 1 April, one series for each branch, a separate one for pharmacy. **An accountant must confirm** | Wave 1 file |
| Wave 1, 4: dues | Always need approval for a self-paying patient | Wave 1 file |
| Wave 1, 5: refunds | A cashier pays out only an approved refund | Wave 1 file; W: some hospitals [need a manager's approval](https://www.centreforsight.net/bill-cancellation-and-refund) |
| Wave 1, 6: new roles | Yes, plus two more: Pathologist and Radiology Technician (parts 4 and 5) | N AAC.3.g |
| Concession limits | Cashier 0%, Billing Head 10%, Hospital Admin above | Blueprint |
| Free follow-up | One within 7 days, same doctor. Number of visits, days, and "same doctor or same department" are settings | W: hospitals vary: [7 days](https://rxdx.in/follow-up-policy/), 3 days, or 30 days at a lower fee; F has the same settings |
| Bed day | Each 24 hours from admission; a part day counts in full. Can be changed to a fixed time of day, midnight, or half days | W: [one regulator](https://medicaldialogues.in/state-news/west-bengal/private-hospitals-cant-charge-patients-for-beds-twice-like-hotels-wbcerc-70510) (West Bengal) requires 24 hours; hospitals vary |
| Refund of a consultation | Full before it starts, none after | W: [several](https://www.medanta.org/patient/refund-cancellation-policy) [hospitals](https://susrut.org/wp-content/uploads/2026/03/Hospital-Policy-SEFRC.pdf) |
| Medicine returns | 30 days, original bill, sealed. Never refrigerated items or injections | W: [one hospital's policy](https://www.bhaktivedantahospital.com/services/24x7/pharmacy/medical) |
| Tax | A rate on each item, service and bed type. **An accountant must enter them.** Extracts say most medicines are 5% since 22 September 2025, and non-ICU rooms above ₹5,000 a day are 5% | W: [medicines](https://www.outlookmoney.com/tax/gst-rates-on-medicines-gst-council-slashes-rates-on-key-lifesaving-cancer-medicines), [rooms](https://busy.in/gst-rates/hospital-bill/). Sources disagree in places |
| Cash limit | Refuse cash of ₹2,00,000 or more from one person in a day or for one bill | W: [Income Tax Department](https://www.incometaxindia.gov.in/w/section-269st) |
| Keeping records | Nothing is deleted. The legal minimum found is 3 years for in-patient records; patients must get copies within 72 hours of asking | W: [medical ethics rules](https://www.nmc.org.in/rules-regulations/code-of-medical-ethics-regulations-2002/) |

## A.5 Still needs a person

These cannot be found on the web: the hospital's real price list, doctors' fees and shares, what each package covers,
its letterhead, its tax registrations, and its medicine list. For the demonstration they are made up and labelled. An
administrator can type them in or import them later.

## A.6 In NABH's hospital tests, but not in this plan

Left out on purpose, so that nobody thinks they were forgotten. Each would be its own decision: registration without a
connection (N AAC.1.g; blueprint B3 rules out offline use), registration by kiosk or website, patient portal and online
booking (B5), blood bank (N COP.3), intensive care scores, ambulance link, diet kitchen, infection control, home care,
tele-consultation, insurance claims sent electronically (N FPM.4), vendor payments (N FPM.2), staff rosters, attendance,
payroll and training (N HRM), and links to ABDM and imaging servers (N IMS.1).

---

# Part B. Administrator settings

**The rule: anything a hospital could want different is a setting on a screen, never fixed in the code.** Added to the
[build blueprint](BUILD_BLUEPRINT.md) as decision B9.

## B.1 What can be changed, and what is corrected instead

| Kind | Examples | How an administrator changes it |
| --- | --- | --- |
| Names and lists | Doctor's name, department, service, medicine, ward | Edit at any time. Every screen shows the new name at once |
| Prices, fees, taxes, rules | Consultation fee, bed charge, discount limit | Edit at any time, from now or from a chosen date. The old price stays in history, and **old bills keep the price they were made with** |
| Passwords and access | Password, role, second sign-in step | Reset or change at any time. **Nobody can see a password**, not even the Super Admin: only a scrambled form is stored |
| Finished records | Issued bill, payment, signed note, signed report, stock movement | Not overwritten. An administrator cancels, refunds, reverses or adds a corrected version, with a reason. The result is right and the history is kept |

The last row is a limit on "change anything at any time", and it is deliberate. The approved blueprint requires it,
NABH tests that a signed report cannot be edited (N AAC.3.g), that a later change is marked as an amendment (N AAC.4.i),
and that the audit log cannot be altered (NC DAC.2.c), and
without it nobody could trust the cash total or a medical record.

## B.2 Every setting

SA Super Admin, HA Hospital Admin (own hospital), BH Billing Head.

| Area | What can be changed | Who | Saved in | State |
| --- | --- | --- | --- | --- |
| **Users** | Name | SA, HA | `user.name` | Built |
| | Reset password: a one-time password shown once | SA, HA | `account.password` | Built |
| | Type a temporary password instead of a random one | SA, HA | same | New |
| | Employee ID, email, phone | SA, HA | `user."employeeId"`, `.email`; `.phone` | First two exist, no screen; phone new |
| | Role, branch, department; approve; remove | SA, HA | `user_role` | Built |
| | Second sign-in step reset; switch account off or on | SA, HA | `passkey`, `two_factor`, `user.status` | Built |
| **Doctors** | Registration number, qualification, speciality, signature image | HA | `doctor_profile` | New. The number is printed on prescriptions |
| | Consulting times, leave, token letters and start number | SA, HA | `doctor_schedule`, `doctor_leave`, `queue_setting` | Built |
| | Fee for each kind of visit, share %, free follow-up | HA, BH | `doctor_fee` | Wave 1 |
| **Roles** | What each role can see and do | SA | `role_permission` | Table built. No screen: today a developer edits the code |
| **Hospital** | Hospital, branch, department, ward, room, team: name, on or off | SA, HA | `hospital`, `branch`, `department`, `location`, `team` | Built |
| | Address, phone, logo, letterhead, tax number | HA | `branch.address` exists; the rest new | Partly |
| **Registration** | Which fields are shown and required; titles; how the patient came; Patient ID format | HA | `setting` | New |
| | Consent wording: written by one person, approved by another | SA, HA | `consent_policy` | Built |
| **Services** | Name, on or off, which department does it, route, time allowed | SA, HA | `service`, `service_department`, `routing_rule` | Built |
| | Bill heading, tax, whether price or quantity can change at the counter | HA, BH | `service` | Wave 1 |
| **Prices** | Price by payer, branch and date; copy a list and raise it by a % | HA, BH | `price_list`, `price` | Wave 1 |
| **Payers** | Insurers, companies, schemes; discount; share; letter needed | HA, BH | `payer` | Wave 1 |
| **Billing rules** | Pay-first switches, bed-day rule, free follow-up, return days, cash limit | HA | `billing_rule`, `setting` | Partly Wave 1 |
| | Who may approve how much | HA | `approval_limit` | Wave 1 |
| | Number series for bills, receipts, admissions | HA | `number_series` | Wave 1. The next number can only go up |
| **Laboratory** | Test lines, units, normal and critical ranges by age and sex, sample type | HA, Pathologist | `test_parameter`, `reference_range` | New |
| **Radiology** | Report templates | HA, Radiologist | `report_template` | New |
| **Medicines** | Medicine, strength, form, minimum stock, tax, high-risk, restricted; who may prescribe | HA, Pharmacist, Store Keeper | `item` | Wave 1, plus new columns |
| | Warning rules for allergies and interactions | HA | `setting`, `medicine_interaction` | New |
| **Beds** | Bed type, daily charges, beds | HA | `bed_type`, `bed` | Wave 1 |
| **Theatre** | Surgeries, packages and what they cover, safety questions | HA | `surgery`, `package`, `package_item`, `setting` | New |
| **Printing** | Bill, receipt, prescription, card, report, certificate layouts | HA | `print_template` | Wave 1 |
| **Security** | Minutes before the screen locks, password length and renewal, failed-try limit | SA | `setting` | New. Fixed in the code today |
| **Audit log** | View, filter, export. Never edit | SA, HA | `audit_log` | Table built, **no screen** (NC DAC.2.c) |
| **Import** | Load prices, medicines, services, doctors from Excel; check first, then save | HA | the tables above | New |

`setting` (new): name, hospital or branch, value, from when, who changed it. A change adds a row, so the old value and
who changed it are always there. Each setting has a type, limits and a default in the code, so a wrong value is refused.

## B.3 The administration screen

One page with a search box: type "fee" or "password" and open the setting. Groups follow B.2. Each setting shows its
value, its default, who changed it last and when.

| Click | What happens |
| --- | --- |
| Save | Checks the value, saves, and writes the audit entry in the same transaction. Every new action uses it at once |
| From a date | Keeps today's value until then |
| History | Every earlier value, who and when |
| Back to default | Adds a new row with the default |

**Safety locks that stay on**, already enforced for accounts and roles: nobody changes their own account or approves
their own role; clinical and administrator roles wait for a second administrator. To add: the last active Super Admin
cannot be switched off, and a change to what a role may do needs a second administrator.

**Super Admin and patients.** Replaced on 2026-12-28: the owner gave the Super Admin everything. Before that: The Super Admin changes settings and accounts, but still cannot open patients or bills.
That was approved on 2026-12-24, and this section does not change it. Wave 1 also gives the Super Admin no access to
**prices**; since the owner wants prices changeable by the Super Admin, `price` should be RCU for that role too.

**Speed:** open 0.5 s, find a setting 0.3 s, save 0.5 s. History loads on click.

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
| Title | choice | No | `patient.title` | New | Card, prescription, bill, reports |
| Given name | text, 120 | **Yes** ("Unknown" if temporary) | `patient."givenName"` | Built | Header, queue, encounter, requests, prints; later every department |
| Family name | text, 120 | No | `patient."familyName"` | Built | Same |
| Sex | female, male, other, unknown | **Yes** | `patient.sex` | Built | Record; later the normal ranges in laboratory |
| Date of birth | date | **One of the two** | `patient."dateOfBirth"` | Built | Age everywhere; the guardian rule; duplicate check |
| Age in years | whole number, 0–120 | **One of the two** | Turned into `patient."dateOfBirth"`, with `"dobEstimated"` = true | Built | Shown as "(estimated)". To add: months and days |
| Mobile | 10–15 digits; +91 removed | **Yes, or a reason** | `patient.mobile` | Built | Search, duplicate check; later messages |
| Why there is no mobile | text, 200 | Only without a mobile | `patient."noMobileReason"` | Built | Record |
| Email | email, 200 | No | `patient.email` | Built | Record |
| Address line | text, 200 | No | `patient."addressLine"` | Built | Record; later bill and discharge summary |
| Mandal | text, 80 | No | `patient.mandal` | New | Same |
| District | text, 80 | No | `patient.district` | New | Same; reports by area |
| Village, town or city | text, 80 | No | `patient.city` | Built, labelled "City" | Same |
| State | text, 80 | No | `patient.state` | Built | Same |
| Postal code | text, 12 | No | `patient."postalCode"` | Built | Same |
| How the patient came | choice | No | `patient.origin` | New | Reports. Each later visit has its own (3.1) |
| Preferred language | choice | No | `patient."preferredLanguage"` | New | Later, prescriptions in Indian languages (blueprint B5) |
| Other ID: kind | ABHA, other hospital's number, other | No | `patient_identifier.type` | Built | Record; duplicate check |
| Other ID: number | text, 60 | With the kind | `patient_identifier.value` | Built | Same. Issuer has a column (`issuer`) but no screen |

Aadhaar is not collected (decision D7).

### Guardian or relative

| Field | Type | Required | Saved in | State | Appears next |
| --- | --- | --- | --- | --- | --- |
| Name | text, 120 | **Under 18** | `patient_contact.name` | Built | Contacts; consent form's "answered by"; later the attendant on admission |
| Relationship | text, 60 | With the name | `patient_contact.relationship` | Built | Same. Free text today; a list would avoid "Father", "father", "F/O" |
| Phone | 10–15 digits | With the name | `patient_contact.phone` | Built | Same. The database refuses an empty phone today; adults' relatives need that allowed |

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
| Insurance | Reference letter number and date; employee name and number | text, date | If the payer needs it | same | new columns on `patient_coverage` | New | OP counter, admission, final bill |
| Status | Deceased, inactive | choice, reason | – | Doctor; Hospital Admin | `patient.status` | No screen, though the code already refuses visits for both | Blocks booking and check-in |
| Merge | Patient ID to keep; reason | text, 20; 500 | **Yes** | Reception, Doctor | `patient_merge` | Built | Merge requests, for a Hospital Admin |

VIP, confidential and referral were on the older system's **OP Consultation** screen, not on registration. They are
in part 3. VIP belongs to the patient, confidential to one visit (Part A).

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
| G6 | Mandal, district, title, origin and preferred language have no columns | Table |
| G7 | Reception is not asked about allergies, insurance or consent while registering. All three are on the next page and easy to miss | Screen |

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
| Reason for coming | `appointment.reason` | Exists. Bookings only: a walk-in has no reason field yet (3.1) |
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
| Balance due | worked out from Wave 1 `charge` and `payment` | Wave 1. Hidden from doctors by default |

## 2.4 Vitals

A nurse or the doctor enters them. One row per reading, so a repeat does not replace the first.

| Field | Type | Required | Saved in (all new) | Appears next |
| --- | --- | --- | --- | --- |
| Oxygen saturation (SpO2) | %, 0–100 | No | `vital_reading.spo2` | Header, prescription print, next visit's trend; later the ward chart |
| Weight | kg, 1 decimal | No | `vital_reading."weightKg"` | Same; dose checks for children |
| Blood pressure, pulse, temperature, breathing rate, height | numbers | No | `vital_reading.systolic`, `.diastolic`, `.pulse`, `."temperatureC"`, `."respiratoryRate"`, `."heightCm"` | Same. Taken from Frappe Health; HANDOFF.md names only SpO2 and weight |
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
| Chief complaint | text | **Yes** | `clinical_record_version.content` | New | Visit history; copy last visit; discharge summary |
| Present illness | text | No | same | New | same |
| General examination | text | No | same | New | same |
| Systemic examination | text | No | same | New | same |
| Treatment plan | text | No | same | New | same |
| Advice | text | No | same | New | Prescription print |
| Provisional diagnosis | one or more: text, code, order | **Yes**, or a final one | `encounter_diagnosis`, kind `PROVISIONAL` | New | Radiology and laboratory request, admission form, theatre note |
| Final diagnosis | one or more | **Yes**, or a provisional one | `encounter_diagnosis`, kind `FINAL` | New | Discharge summary, medical records, reports |
| Diagnosis code | code, suggested | No | `encounter_diagnosis."icdCode"` | New | Same |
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
| Reason or question for the department | text, 300 | Scans only | `service_request."clinicalNote"` | New | Laboratory and radiology screens |
| Quantity | whole number | No, 1 | `service_request.quantity` | New | The charge. Needed for services such as oxygen by the hour |
| Price for this payer | read only | – | Wave 1 `price` | Wave 1 | Doctors can read prices in the Wave 1 table. Shown by default |
| Status and result | read only | – | `work_item.status`, `.outcome`; later the signed result | Status built, result new | Doctor's screen, next visit |

What to change on the screen: add several tests in one go, search instead of one long list, and group by type. Today
the list holds every active service, including administrative ones such as insurance pre-authorisation.

## 2.7 Medicines (prescription)

A prescription is separate from what the pharmacy gives out. The pharmacist never changes it.

| Field | Type | Required | Saved in (all new) | Appears next |
| --- | --- | --- | --- | --- |
| Number, doctor, time | automatic | – | `prescription.number`, `"issuedById"`, `"issuedAt"` | Print, pharmacy |
| Status | draft, issued, replaced, cancelled | – | `prescription.status` | Pharmacy sees issued ones only |
| Medicine | choice from Wave 1 `item`, or typed and marked "not stocked" | **Yes** | `prescription_line."itemId"`, `"medicineName"` | Pharmacy sale, already filled in |
| Dose and unit | number and choice | **Yes** | `prescription_line."doseQuantity"`, `"doseUnit"` | Same; print |
| Morning, afternoon, evening, night | amount for each | One of these, or "every … hours", or "when needed" | `prescription_line.morning`, `.afternoon`, `.evening`, `.night`, `"everyHours"`, `"whenNeeded"` | Same; later the nurse's medicine chart |
| Days | whole number | **Yes**, unless "when needed" | `prescription_line.days` | Same |
| Route | choice, default from the medicine | **Yes** | `prescription_line.route` | Same |
| Food | before, after | No | `prescription_line."foodTiming"` | Same |
| Instructions | text, 200 | No | `prescription_line.instructions` | Same |
| Total quantity | worked out; can be changed | – | `prescription_line.quantity` | Pharmacy sale and stock |
| Changed or cancelled because | text, 300 | When replacing | `prescription.reason`, `"replacesId"` | History |

Timing, route and food are saved as choices, never only as text, so that they can be translated and charted later.

**Allergy warning.** Allergies are typed text, so the system cannot reliably match them to a medicine. Until allergies
are chosen from a list, the screen must show them beside the medicines and say that nothing is checked automatically.
The fix is a new link from `patient_allergy` to a medicine or ingredient, chosen from a list. Also needed: a warning for a
repeated order (N COP.1.k), high-risk medicines marked (N MOM.2.c), and some medicines limited to named doctors
(NC COP.1.f).

## 2.8 What each click does

| Click | What happens | State |
| --- | --- | --- |
| Start consultation | See 2.2 | Built |
| Save draft | Saves the note and medicines. Shows "Saved" with the time only after the database confirms. A second open tab is refused, not overwritten | New |
| Record vitals | Adds one `vital_reading` | New |
| Copy previous visit | Fills the **draft** from an earlier signed note. Each copied medicine is marked with its old date and must be accepted. Vitals are never copied. Diagnosis, medicines and advice are copied | New |
| Send tests | Creates the requests and their department tasks at once. Pressing twice sends once | Built for one service at a time |
| Cancel a test | Allowed until the department starts work, with a reason | Built. After billing it must also reverse the charge |
| Complete consultation | In one transaction: signs the note, issues the prescription, ends the encounter and the queue place, and, unless the doctor unticks it, the visit if nothing else is waiting. Then offers Print | Ending built; signing and issuing new |
| Print prescription | Opens the print page and records the copy in Wave 1 `printed_document`. A second copy prints "Duplicate" | New |
| Correct a signed note | Creates a new version with a reason. The old one stays readable | New |
| An earlier visit | Opens it beside the current note, read only | New. Today it opens another page |
| Admit, Refer | Not part of this screen yet. Admission is part 8. Referral: to whom, reason, urgency, notes, chosen records; the other doctor accepts it. Saved in a new `referral` | New |

## 2.9 Who can see and change it

"List and encounter" and "Tests" follow the code today. Vitals, note, prescription and everything for the Cashier are
proposals.

| Role | List and encounter | Vitals | Note, diagnosis | Tests | Prescription |
| --- | --- | --- | --- | --- | --- |
| Doctor of the encounter | RCU and A | RCU | RCU, signs | RCU | RCU, issues |
| Another doctor caring for the patient | R; takes over with a reason | R | R | R | R |
| Nurse in the department | R, cancel before it starts | RCU | R | Create, naming the doctor | R |
| Radiologist | R, the encounter that raised the request | – | Diagnosis and reason only | Their department's | – |
| Laboratory Technician | – | – | – | Their department's | – |
| Pharmacist | – | – | – | Their department's | R, issued only (G10) |
| Receptionist | Queue only | – | – | Requests they raised | Reprint only |
| Cashier, Billing | Visit only | – | – | Item, price and status, never the note | Same |
| Hospital Admin, Super Admin | Visits (Hospital Admin only) | – | – | – | – |

- The existing `encounter` permissions fit the note without a new resource: "approve" already means the doctor who may run
  the encounter. A nurse holds "update", so the note must check "approve", or a nurse could edit it.
- `order`, `result` and `dispensing` are in the permission table but **no code uses them yet**. Requests are guarded by
  `work-item`, which nurses hold too. So a nurse can raise a test today, although the approved matrix gives nurses only
  "read" on orders.
- Under the current rule, a doctor caring for a patient can open that patient's encounters from **every** department and
  branch. Once notes exist, they become readable too, except for visits marked confidential.
- Access ends 30 days after the encounter closes (7 days if it never started). After that a doctor cannot open or
  correct their own old note without a new encounter; emergency access would open it to read only. The access rule must let an author open their own notes.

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
| G9 | `doctor_fee` has first visit, follow-up, emergency and in-patient. Nothing on the visit or encounter says which one applies. The older system also chose a consultation type and a case type | **Wave 1** |
| G10 | A pharmacist opens a patient only through a task or encounter in the pharmacy. A prescription that is not a task would be invisible to them. Either issuing one creates a pharmacy task, or the access rule must include prescriptions | Design; decide with the pharmacy part |
| G11 | `item` has no strength (500 mg) or form (tablet, syrup, injection). A doctor cannot choose safely without them, and the total quantity cannot be worked out | **Wave 1** |
| G12 | `item` does not say which hospital it belongs to, while `payer`, `price_list` and `bed_type` do | **Wave 1** |
| G13 | Only `payment` has a press-once key in Wave 1. `bill`, `credit_note`, `approval_request` and `admission` need one, and so will `prescription` | **Wave 1** |
| G14 | Investigation packages (one name, many tests) are in the older system and in no Wave 1 table. The blueprint has packages in Wave 3, so a doctor would order each test alone until then | See G19 |
| G15 | A request whose only task is refused stays "Under way" (already known). Once tests are billed, that would leave the patient charged for refused work | Code; fix before billing tests |

---

# Parts 3 to 12: how to read the tables

- **State:** B built, W1 in the proposed Wave 1 tables, N new. New names are proposals.
- **Req:** "Yes" is needed to save. Nearly all of this is unbuilt, so these are proposals until marked B.
- Every new record also stores the patient, visit, branch, who and when, and carries a press-once key.
- "Reads" means shown, never typed. Sources use the tags of A.1. Fields without a tag come from the older system (O).
- Speed targets are the blueprint's. **Nothing in parts 3 to 12 has been timed**, because it does not exist yet.

---

# Part 3. OP counter and billing

One screen, `/billing/counter`: find or register, choose the doctor, take the money, print, and the patient is in the
queue. Usable by keyboard alone.

## 3.1 New visit and payment

| Field | Type | Req | Who | Saved in | State | Appears next |
| --- | --- | --- | --- | --- | --- | --- |
| Patient | search | Yes | Reception, Cashier | `visit."patientId"` | B | Everywhere |
| Department, doctor | choice | Yes; doctor optional | same | `visit."departmentId"`, `."providerId"` | B | Queue, doctor's list |
| Visit kind | first, follow-up, emergency | Yes; suggested from history | same | `encounter."consultationKind"` | N | Fee, doctor's list |
| Case type | general, medico-legal | Yes, "general" | same | `visit."caseType"` | N | Doctor, ward, medico-legal form |
| Reason for coming | text, 200 | No | same | `visit.reason` | N | Doctor's list |
| How they came; referrer | choice | No | same | `visit.origin`, `."referrerId"` | N | Referral report |
| VIP; confidential | yes/no | No | same | `patient."isVip"`; `visit."isConfidential"` | N | Mark on screens; access rule |
| Payer | choice, "self" | Yes | same | `patient_account."payerId"` | W1 | Every later price, admission, final bill |
| Policy or company letter | choice from the patient's | If the payer needs it | same | `patient_coverage` | B + N columns | Admission, claim |
| Fee | reads `doctor_fee` | – | – | `charge` | W1 | Bill, doctor's share |
| Concession | % or amount, reason | No | same | `approval_request` | W1 | Approver's list, then the bill |
| Due | amount, reason | No | same | `approval_request` | W1 | Due list, patient header |
| Payment | cash, UPI, card, bank, cheque; one or several | Unless due or credit | same | `payment` | W1 | Receipt, cashier's session, scroll |
| Reference | text | For anything but cash | same | `payment.reference` | W1 | Daily matching |

## 3.2 Tests, dues, cancellations, other money

| Screen | Fields | Saved in | State | Appears next |
| --- | --- | --- | --- | --- |
| Tests and services | Reads the doctor's orders; service, quantity, price, discount can be added | `service_request`, `charge` | B, W1 | Laboratory or radiology list |
| Collect a due | Reads what is owed; amount, mode | `payment`, `payment_allocation` | W1 | Scroll; due list shrinks |
| Cancel a bill | Lines, reason; approver | `approval_request`, `credit_note` | W1 | Order is stopped; refund list |
| Refund | Reads the approved amount; mode | `payment` (refund) | W1 | Scroll |
| Other money in or out | Category, person, amount, reason | `cash_entry` | W1 | Scroll |
| Open or close the counter | Counter, opening cash; counted cash, handed to | `cashier_session` | W1 | Shortage or excess in the scroll |
| Approvals | Reads the request; accept or refuse, note | `approval_request` | W1 | Counter is told at once |

## 3.3 Clicks

| Click | What happens |
| --- | --- |
| Save and print | In one transaction: visit, encounter, token, charge, bill, payment. Then the receipt and OP card. If the fee must be paid first, the token appears in the queue only now |
| Ask approval | Sends the request to people whose limit covers it. The bill waits. The approver signs in with their own account |
| Reprint | Same bill, marked Duplicate, counted in `printed_document`. NABH's test allows no more than two (N FPM.3.b) |
| Cancel | Refused once the work has started, unless the Billing Head approves |

## 3.4 Roles and speed

| Role | Counter | Concession, due, refund | Close counter | Reports |
| --- | --- | --- | --- | --- |
| Reception, Cashier | Create | Ask; pay an approved refund | Own | Own |
| Billing Executive | Create, cancel by request | Ask | Own | Branch |
| Billing Head, Hospital Admin | See | Approve within limit, never their own | Any | Branch or hospital |
| Doctor, Nurse, Laboratory | – | – | – | – |

Speed: find a patient 0.3 s; save 0.5 s; a bill with 500 lines 1 s. First: search box and today's counter total. On
click: earlier bills, payer details, concession, line details.

---

# Part 4. Laboratory

## 4.1 Test setup (administrator)

| Field | Type | Req | Saved in | State |
| --- | --- | --- | --- | --- |
| Test name, code, department | text, choice | Yes | `service` | B |
| Sample type, container, amount, fasting note | choice, text | Sample type | `lab_test_setup` | N |
| Lines on the report: name, unit, number or text or choice, order | – | One or more | `test_parameter` | N |
| Normal range by sex and age; critical low and high | numbers | For number lines | `reference_range` | N; F has the same split |
| Second unit and conversion | number | No | `test_parameter` | N; NC AAC.3.d |
| Time allowed | minutes | No | `service."defaultTurnaroundMinutes"` | B, no screen |
| Sent to an outside laboratory | choice | No | `lab_test_setup."outsideLabId"` | N; N AAC.3.m |
| Packages: one name, many tests | list | – | `package` (kind: tests) | N |

## 4.2 Work

| Step | Field | Type | Req | Who | Saved in | State | Appears next |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Ordered | reads test, priority, doctor, note, paid or not | – | – | – | `service_request`, `work_item` | B | – |
| Collected | Sample number and barcode | automatic | Yes | Technician, Nurse | `sample.number` | N | Label, all later steps |
| | Collected by, when | automatic | Yes | same | `sample` | N | Report |
| Received | Accept, or reject with a reason | choice | Yes | Technician | `sample.status`, `.reason` | N | Rejected: asks for a **new** sample and keeps the old one (N AAC.3.h) |
| Result | Value for each line | as set up | Yes | Technician | `test_result.value` | N | Report, doctor's screen |
| | High, low, critical | worked out | – | – | `test_result.flag` | N | Colour, word and icon (N AAC.3.i) |
| | Method, comment | text | No | Technician | `test_result` | N | Report |
| Critical | Told whom, when, read back | person, time | For critical values | Technician | `critical_notice` | N | Doctor's list; delay report (H AAC.6.g; N COP.1.m) |
| Signed | Sign | button | Yes | **Pathologist** | `clinical_record_version` | N | Print, doctor, patient's Results tab. Locked (N AAC.3.g) |
| Corrected | New value, reason | – | Yes | Pathologist | new version | N | "Corrected report"; doctor is told |

## 4.3 Clicks

| Click | What happens |
| --- | --- |
| Collect | Makes the sample, prints the label. Refused if payment comes first and is missing |
| Save results | Saves a draft. The doctor does not see it |
| Sign | Locks the report, completes the request, tells the doctor. The test can no longer be cancelled |
| Print | Letterhead. Refused before signing |

## 4.4 Roles and speed

Technician: collect, receive, enter. Pathologist: all, and signs. Doctor and nurse caring for the patient: see signed
results. Billing: test name and status only. **Gap: today's roles let nobody sign a laboratory result**: the
Laboratory Technician has "RCU" on results and no "approve", and there is no Pathologist role.

Speed: work list 0.5 s; save or sign 0.5 s; new order appears in 2 s. First: today's open samples, urgent first. On
click: result entry, earlier results, history.

---

# Part 5. Radiology

| Step | Field | Type | Req | Who | Saved in | State | Appears next |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Ordered | reads scan, reason, diagnosis, priority | – | – | – | `service_request` | B + N note | – |
| Booked | Machine or room, time | choice | If the scan needs a slot | Radiology Technician | `imaging_study` | N | Machine list |
| Safety | Pregnant? Contrast allergy? Metal implant? | yes/no | By scan type; questions are settings | Technician | `imaging_study.answers` | N | Radiologist |
| Ultrasound in pregnancy | Form F fields | form | **Yes, by law**; no blanks | Radiologist | `pcpndt_form` | N | Printed form, register. W: [Form F](https://lawbhoomi.com/what-records-must-an-ultrasound-clinic-maintain-under-the-pcpndt-act/) |
| Done | By, when, films used | – | Yes | Technician | `imaging_study` | N | Report list |
| Report | Rough findings | text or voice | No | Radiologist | draft version | N | AI draft |
| | History, technique, findings, impression | text, from a template | Findings, impression | Radiologist | `clinical_record_version.content` | N | Doctor, Results tab |
| | Urgent finding told to | person, time | If marked urgent | Radiologist | `critical_notice` | N | Doctor's list |
| Signed | Sign | button | Yes | Radiologist | `clinical_record_version` | N | Print. Locked |

| Click | What happens |
| --- | --- |
| Write with AI | Turns rough findings into a draft marked "AI draft, not checked". Sends no name, ID or date of birth. **Off** until the owner approves a service |
| Sign | The named radiologist takes responsibility. A draft can never be printed |

Status words: booked, under way, done, reported (N AAC.4.e). Images are not stored, as in the older system; a link to an
image server comes later.

Roles: **Radiology Technician (new)** books and marks done; Radiologist reports and signs; doctor and nurse caring for the
patient see signed reports. Speed: as the laboratory. First: today's list. On click: report editor, earlier reports.

---

# Part 6. Pharmacy

## 6.1 Sale

| Field | Type | Req | Who | Saved in | State | Appears next |
| --- | --- | --- | --- | --- | --- | --- |
| Patient, or a walk-in's name and mobile | search or text | Yes | Pharmacist | `pharmacy_sale` | N | Bill |
| Prescription | reads the issued one | For prescription-only medicines | – | `pharmacy_sale."prescriptionId"` | N | Doctor sees what was given |
| Outside doctor's name and address | text | If there is no prescription here | Pharmacist | `pharmacy_sale."prescriberName"` | N | Schedule H1 register |
| Medicine | reads the prescription; can add | Yes | same | `pharmacy_sale_line."itemId"` | N | Stock, bill |
| Batch | choice: soonest expiry first; shows stock, expiry, MRP | Yes | same | `pharmacy_sale_line."batchId"` | N | `stock_movement` |
| Quantity | number, not above stock | Yes | same | `pharmacy_sale_line.quantity` | N | Same |
| Different medicine given, reason | choice, text | If changed | same | `pharmacy_sale_line` | N | Doctor's screen. The prescription is not changed |
| Second person checked | user | For high-risk medicines | second pharmacist | `pharmacy_sale_line."checkedById"` | N | Audit. H MOM.6.e; N MOM.2.c |
| Label: patient, medicine, dose, timing | printed | Yes | – | `printed_document` | W1 | Patient (H MOM.6.d) |
| Price, tax, discount | reads; discount within limits | – | – | `charge` | W1 | Bill, scroll |
| Payment | as 3.1 | OP yes; IP goes to the account | same | `payment` | W1 | Scroll |

## 6.2 Other pharmacy screens

| Screen | Fields | Saved in | State | Appears next |
| --- | --- | --- | --- | --- |
| Ward requests | Reads the ward's request; batch, quantity given | `medicine_request_line`, `stock_movement`, `charge` | N, W1 | Nurse's "to receive"; running bill |
| Return | Bill, line, quantity, condition | `sale_return`, `stock_movement`, `credit_note` | N, W1 | Refund, or less on the running bill |
| Consumables used | Patient, item, batch, quantity | `stock_movement`, `charge` | W1 | Running bill |
| Dues, reprint | As part 3 | – | W1 | – |
| Recall a batch | Batch, reason | `item_batch` marked recalled | N | Sale is blocked; lists who received it (H MOM.6.b; N MOM.2.j) |
| Schedule H1 register | Reads prescriber, patient, medicine, quantity | from sales | N | Print. Kept 3 years. W: [Drugs Rules](https://lawbhoomi.com/regulation-of-prescription-medicines/) |

## 6.3 Clicks, roles, speed

| Click | What happens |
| --- | --- |
| Give and bill | In one transaction: stock down, charge, bill, payment. Expired or short stock is refused. Two people selling the last strip: one succeeds |
| Accept return | Back to stock only if sealed and in date; otherwise to a "do not sell" store |

Pharmacist: all of the above. Nurse: ask and receive. Doctor: sees what was given. Billing: sees amounts.
Speed: find a medicine 0.3 s; save 0.5 s. First: waiting prescriptions and ward requests. On click: batches, history.

---

# Part 7. Stores

| Screen | Field | Req | Who | Saved in | State | Appears next |
| --- | --- | --- | --- | --- | --- | --- |
| Vendor | Name, tax number, drug licence, phone, payment days | Name | Store Keeper, HA | `vendor` | N | Orders, goods received |
| Medicine or item | Name, generic, **strength, form**, category, unit, pack size, HSN, tax, minimum, maker | Name, unit | Store Keeper | `item` | W1 + N columns | Doctor's list, sales |
| | Schedule (H, H1, X), keep cold, look-alike, high-risk, restricted | No | same | `item` | Partly W1 | Warnings, registers (N MOM.1.a, NC COP.1.f) |
| Purchase order | Vendor, items, quantity, price, delivery date | Yes | Store Keeper; HA approves | `purchase_order` | N | Goods received, filled in (N FPM.1.d) |
| Goods received | Vendor, invoice number and date | Yes | Store Keeper | `goods_receipt` | N | Vendor dues |
| | Batch, expiry, received, free, price, discount, tax, MRP | Yes; expiry if it has one | same | `goods_receipt_line`, `item_batch` | N, W1 | Sellable stock |
| Correct a receipt | Lines, reason | Yes | Store Keeper; HA approves | reversing `stock_movement` | W1 | Stock |
| Department request | Item, quantity | Yes | any department | `stock_request` | N | Store's list |
| Issue | Reads the request; batch, quantity | Yes | Store Keeper | `stock_movement` | W1 | Department's stock |
| Return to store or vendor | Batch, quantity, reason | Yes | department, Store Keeper | `stock_movement`, `vendor_return` | W1, N | Stock, vendor credit |
| Count | Counted quantity, reason for the difference | Yes | Store Keeper; HA approves | `stock_count`, `stock_movement` | N, W1 | Loss report |

| Click | What happens |
| --- | --- |
| Receive | Stock goes up in the same transaction. A repeated vendor and invoice number is refused |
| Issue | Moves stock from one store to the other. Never below zero |
| Read invoice photo | Later: AI fills the form, a person corrects it |

Automatic lists: below minimum (N MOM.1.c), and near expiry, starting at 90 days, a setting (N MOM.2.i uses 30 as an
example). Roles: Store Keeper; Pharmacist for the pharmacy store; HA approves. Speed: stock list 0.5 s; save 0.5 s.
First: items needing action. On click: batches, movement history.

---

# Part 8. Admission and beds

| Field | Type | Req | Who | Saved in | State | Appears next |
| --- | --- | --- | --- | --- | --- | --- |
| Admission advised, reason, expected days | reads the doctor's order | – | Doctor | `admission_request` | N | Admission desk list |
| Patient, payer, policy | reads | – | – | `admission`, `patient_account` | W1 | – |
| Kind | planned, emergency, day care | Yes | Reception | `admission.kind` | N | Rules, reports |
| Main and second doctor | choice | Main | same | `admission` | W1 | Ward, rounds, bill |
| Provisional diagnosis | reads the doctor's | Yes | Doctor | `encounter_diagnosis` | N | Form, theatre, summary |
| Bed | vacant beds only, by ward and type | Yes | same | `bed_stay."bedId"` | W1 | Bed board, daily charge |
| Bed type the payer allows | reads `payer`; warns if higher | – | – | `payer` | N | Patient's extra share |
| Attendant | name, relation, phone | Yes | same | `patient_contact` | B | Ward, form |
| Expected discharge | date | No | Doctor | `admission` | N | Bed board, expected vacancies (N AAC.5.c) |
| Estimate given | amount, from the package or typical stay | Setting, on | Billing | `estimate` | N | Printed and signed; compared with the bill. Given again when the plan changes (H PRE.6.c, d; N FPM.3.c) |
| Advance | amount, mode | No | Cashier | `payment` (advance) | W1 | Running bill |
| Credit limit | amount | No | Billing Head | `patient_account."creditLimit"` | W1 | Warning when passed |
| Medico-legal details | police station, number, injuries | If medico-legal | Doctor | `medico_legal_case` | N | Register, summary (N COP.4.b) |

**Bed board:** vacant, occupied, reserved, being cleaned, discharge planned, out of use, each with a word and icon.

| Click | What happens |
| --- | --- |
| Admit | Visit, admission, account and bed together. Two people choosing one bed: one succeeds, the other is told |
| Move bed | New bed, time, reason. Ends the old stay and starts the new one at that moment. The old bed becomes "being cleaned" |
| Bed ready | Makes it vacant |
| Change payer | From a chosen time. See gap G22 |
| Change doctor | From a chosen time; history kept |

Bed charges are added by a background job once for each bed-day, using the rule in force. Roles: Reception and Billing
admit; Doctor advises; Nurse moves beds and marks them ready; Hospital Admin sees. Speed: bed board 0.5 s, and a change
shows on other screens in 2 s. First: one ward. On click: patient, stay history, other wards.

---

# Part 9. Nursing

Opened from the bed board: one patient page with these tabs.

| Tab | Field | Req | Who | Saved in | State | Appears next |
| --- | --- | --- | --- | --- | --- | --- |
| First assessment | Vitals, allergies, pain, fall risk, skin, diet, belongings | Nurse: at admission (H AAC.4.d). Doctor: within a time the hospital sets | Nurse; Doctor for the medical part | `clinical_record` | N | Care plan, summary |
| Vitals chart | as 2.4 | As ordered | Nurse | `vital_reading` | N | Doctor, trend |
| Nursing notes | What happened, response to care | Each shift | Nurse | `clinical_record` | N | Next shift (N COP.2.a) |
| Care plan | Goals, treatment, needs after discharge; doctor in charge signs | Doctor signs within 24 hours (H AAC.4.f) | Nurse, Doctor | `clinical_record` | N | Orders, summary |
| Doctor's orders | Medicines, tests, diet, instructions | – | Doctor | `prescription`, `service_request`, `care_order` | N, B | Medicine chart, pharmacy, laboratory |
| Medicine chart | Given, held or refused; dose, route, time; reason if not given | Yes | Nurse | `medicine_administration` | N | Doctor; summary (N MOM.3.b) |
| | Second nurse checked | For high-risk medicines | second nurse | same | N | Audit |
| Ask the pharmacy | Reads the orders; quantity | Yes | Nurse | `medicine_request` | N | Pharmacy's ward requests |
| Received; return | Quantity | Yes | Nurse | same | N | Stock, bill |
| Fluids in and out | Kind, amount, time | If ordered | Nurse | `fluid_entry` | N | Doctor; daily total |
| Services | Oxygen, nebuliser and others; start and stop, or number | Yes | Nurse | `service_request`, `charge` | B, W1 | Running bill |
| Doctor's visit, visiting specialist | Doctor, kind | Yes | Nurse | `charge` | W1 | Doctor's share, bill |
| Handover | Situation, background, assessment, advice; taken by | Each shift | Nurse, Doctor | `handover` | N | Next shift (N COP.2.b) |
| Incident | Fall, medicine error, near miss, reaction, pressure sore; what happened, action | As it happens | Any clinical role | `incident` | N | Quality report (H MOM.8.c; N MOM.4.b) |
| Ready for discharge | Doctor's decision | – | Doctor | `admission` | N | Starts part 11 |

| Click | What happens |
| --- | --- |
| Give | First identify the patient by wristband scan or Patient ID (H MOM.7.c; N MOM.3.a). Then shows medicine, dose, route and time to confirm. A dose already given cannot be given again |
| Cancel a service | Reason needed; reverses the charge |

Roles: nurses of the ward; the patient's doctors; the pharmacist sees requests only. Speed: ward list 0.5 s; save a dose
0.5 s. First: doses due now and overdue. On click: charts, notes, running bill (amounts are hidden from nurses, setting).

---

# Part 10. Operation theatre

| Screen | Field | Req | Who | Saved in | State | Appears next |
| --- | --- | --- | --- | --- | --- | --- |
| Surgery setup | Name, department, usual anaesthesia, usual time, price or package | Name | HA | `surgery`, `price` | N, W1 | Booking |
| Package setup | Price, days, counted from admission, surgery or the day before; what is covered, up to how much | Yes | HA | `package`, `package_item` | N | Bill |
| Booking | Theatre, date, start, end | Yes | Doctor, theatre nurse | `surgery_booking` | N | Theatre calendar. Overlaps are refused |
| | Surgeries, surgeons, anaesthetist, team | Yes | same | `surgery_booking_member` | N | Fees, note |
| | Diagnosis before surgery | Yes | Doctor | `encounter_diagnosis` | N | Note (H COP.14.b) |
| | Moved or cancelled: reason | Yes | same | `surgery_booking` | N | Quality report |
| Before surgery | Anaesthesia check: fit, fit with conditions, not fit | Yes | Anaesthetist | `clinical_record`; routing exists | N, B | Opens the booking |
| | Consent: surgery, by the surgeon; anaesthesia, by the anaesthetist; blood. Procedure, risks, benefits, alternatives, who does it, language | Yes | the person doing it | `procedure_consent` | N | Checklist (H PRE.4.c, e; COP.13.d) |
| Safety checklist | Right patient, right site, consent signed, allergies, blood thinners; before anaesthesia, before the cut, before leaving | Yes | theatre nurse, surgeon, anaesthetist | `safety_checklist` | N | Surgery cannot start until the first part is done. Questions are settings. F asks similar ones |
| Anaesthesia record | Check just before; type; medicines, dose, time; temperature, heart rate and rhythm, breathing, blood pressure, SpO2, CO2 at intervals; events; state after; fit to leave recovery | Yes | Anaesthetist | `anaesthesia_record`, `vital_reading` | N | Ward, summary (H COP.13; N COP.6.f) |
| Theatre note | Start, finish, procedure, findings, implants with batch number, specimen, blood loss, diagnosis after | Procedure, findings | Surgeon | `clinical_record` | N | Summary; specimen to laboratory (N COP.6.g) |
| | Plan after surgery | Yes | Surgeon, anaesthetist | same | N | Ward orders (H COP.14.f) |
| Items used | Item, batch, quantity | Yes | theatre nurse | `stock_movement`, `charge` | W1 | Bill or package |
| Charges | Reads theatre rent, fees; can be changed with approval | – | Billing | `charge` | W1 | Bill |

| Click | What happens |
| --- | --- |
| Book | Creates the anaesthesia check first, as routing does today |
| Finish | Records the end, adds charges once, sends the patient to recovery. The note must be written before the patient leaves recovery (H COP.14.e) |

A charge covered by a package shows at ₹0 with its real value kept, so the package's profit can be seen. Roles: doctors and
nurses of the theatre department; Billing sees charges. Speed: calendar 0.5 s; save 0.5 s. First: today's list.

---

# Part 11. Discharge

Medical discharge and settling the bill are separate steps. A visible timer runs as NABH defines it: from the consultant
approving discharge to the patient leaving the ward (H, indicator 24). Each step below can hold a reason for delay
(N AAC.6.c).

## 11.1 Discharge summary

Written by the doctor, saved as `clinical_record` (N), printed on the letterhead. "Reads" means it fills itself in.

| Field | How it is filled | Req |
| --- | --- | --- |
| Name, ID, age, sex, doctor, department, admitted, discharged | Reads | Yes |
| Reason for admission, complaints, history, examination | Reads the first assessment; editable | Reason |
| Important findings and results | Reads signed reports; doctor picks | Yes |
| Diagnosis, code | Reads final diagnoses | Yes |
| Surgery or procedure | Reads theatre notes | If any |
| Course in hospital, treatment given | Text; medicines read from the chart | Yes |
| Condition at discharge | Text | Yes |
| How the patient left | cured, improved, referred, against advice, absconded, died | Yes |
| Medicines to take home | Reads current medicines, beside those taken before admission: keep, stop or change each | Yes, or "none" (H MOM.4.e; N MOM.2.h) |
| Advice, diet, review date | Text, date | Yes (H AAC.13.c) |
| When and how to get urgent help | Text, from a template | Yes (H AAC.13.d) |
| Cause of death | Text and code | If the patient died (H AAC.13.e) |
| Delivery details | Mother, baby, time, weight | For births |

The 6th edition asks for "standardised content" and names only the marked rows. The other rows come from the older system,
and any row can be made required or optional. A patient leaving against advice also gets a summary (H AAC.12.d).

## 11.2 Clearing and the final bill

| Step | Who | What is saved | State |
| --- | --- | --- | --- |
| Discharge decided | Doctor | `admission."dischargeDecidedAt"` | N |
| Return medicines; finish or cancel open tests | Nurse, Pharmacy | `sale_return`; `service_request` | N, B |
| Summary signed | Doctor | `clinical_record_version` | N |
| Check the bill: nine headings, each opens to its lines | Billing | reads `charge` | W1 |
| Payer's part and patient's part; claim or approval number | Billing, Insurance | `charge`; `insurance_claim` | W1, N |
| Concession, due | Billing asks; approver decides | `approval_request` | W1 |
| Issue the bill; take or refund the balance | Billing, Cashier | `bill`, `payment` | W1 |
| Leave | Nurse | `admission`, `bed_stay` ended | W1 |

| Click | What happens |
| --- | --- |
| Print provisional | Marked "Provisional" or "Interim", for summary or bill (N AAC.6.e) |
| Issue final bill | Refused while tests, returns or unbilled services are open, unless the Billing Head overrides with a reason. F has the same switches |
| Discharge | Ends the stay and frees the bed for cleaning. Needs a signed summary, and a settled bill or an approved due |
| Undo discharge | Same day only (O), Hospital Admin, with a reason. If the bed is taken, a new bed is chosen |

Roles: Doctor writes and signs; Billing settles; Cashier takes money; Nurse sees progress. Speed: 500-line bill 1 s;
summary 0.5 s. First: headings and balance. On click: the lines under a heading.

---

# Part 12. Reports

All read the saved records. Nothing is typed and no total is stored twice, so two reports for the same dates must agree.

| Group | Reports | Reads | Who |
| --- | --- | --- | --- |
| Cash (scroll) | By cashier, day, month, year, mode; other money; concessions; dues; refunds; cancelled bills; shortages | `payment`, `cash_entry`, `credit_note`, `approval_request`, `cashier_session` | Cashier: own. Billing Head, HA: all |
| Income | By department, doctor, service, payer; doctor's share | `charge` | Billing Head, HA |
| Out-patient | Visits by date, department, doctor; new and follow-up; waiting time | `visit`, `encounter`, `queue_entry` | HA, Department Manager |
| In-patient | In the hospital now by ward; admissions, discharges, how they left; days stayed; beds in use | `admission`, `bed_stay` | HA, Billing |
| Laboratory, radiology | Tests by payer, department, doctor; time taken; rejected samples; critical results told late | `service_request`, `sample`, `critical_notice` | HA, Pathologist, Radiologist |
| Pharmacy | Sales with tax, by maker; profit; returns; H1 register | `pharmacy_sale`, `charge`, `stock_movement` | Pharmacist, HA |
| Stores | Stock now, opening and closing, received, issued, near expiry, below minimum, past purchases | `stock_balance`, `stock_movement`, `goods_receipt` | Store Keeper, HA |
| Theatre | List, hours used, cancelled, package profit | `surgery_booking`, `charge` | HA |
| Medical records | Records by diagnosis code; births, deaths; medico-legal; copy requests and the 72-hour limit | `encounter_diagnosis`, `admission` | HA, new Records role |
| Quality | From the 32 indicators in H: time to first assessment; waiting time for a doctor and for tests; discharge time; reporting errors; medicine errors and reactions; surgeries moved, unplanned returns to theatre, checklist followed; returns to intensive care and emergency; falls; pressure sores; incomplete consent; emergency medicines out of stock | `encounter`, `queue_entry`, `admission`, `surgery_booking`, `incident`, `stock_balance` | HA |
| Tax | Taxable value and tax by rate | `charge`, `credit_note` | Billing Head, HA |

| Control | What it does |
| --- | --- |
| Dates, branch, department, doctor, payer | Nothing loads until Show is pressed |
| A total | Opens the bills behind it |
| Excel, PDF | Same figures and filters. Each export is audited. Clinical reports need a clinical role |

Management reports hold totals, not patient names, unless the role can open patients. Speed: one month's collection 3 s;
others 3 s. First: totals. On click: the lines.

---

# Wave 1 tables: what is missing, from all parts

**The Wave 1 tables are still not approved.** With these changes they would support every part above.

| # | Table | Problem | Change | From |
| --- | --- | --- | --- | --- |
| G1 | `patient_coverage` (exists) | No link to the payer | Add payer; letter number and date; employee name and number | 1 |
| G2 | Permissions | Cashier, Billing Head and Store Keeper have no stated access to patients or visits | Cashier, Billing Head: patient R, visit R, coverage R. Store Keeper: none. Super Admin: price RCU | 1, B |
| G5 | – | No list of referrers | Add `referrer`, linked from the visit | 1 |
| G8 | `charge` | A consultation is neither a service nor an item | Allow a third kind, consultation, priced from `doctor_fee` | 2 |
| G9 | `encounter` (exists) | Nothing says first visit or follow-up | Add `consultationKind` | 2, 3 |
| G11 | `item` | No strength or form. Also no drug schedule, cold storage, look-alike or restricted mark | Add them | 2, 6, 7 |
| G12 | `item` | Hospital not stated | One shared list, like `service`; price and stock are by hospital and store | 2 |
| G13 | `bill`, `credit_note`, `approval_request`, `admission` | No press-once key | Add one | 2, 3 |
| G16 | `charge` | "Reversed at most once" stops a **part return**: 5 tablets of 10 | Allow several reversals, never more than the original in total | 6, 9 |
| G17 | `charge` | "One charge per source" allows only one charge for a whole bed stay, though it is charged daily | Include the day in the source | 8 |
| G18 | `charge` | No way to say "covered by the package" | Add the package and the covered amount | 10 |
| G19 | – | No table for packages of tests or surgery; blueprint has them in wave 3 | Agree now that a package has a price like a service, or `price` must change later | 4, 10 |
| G20 | `bed` | No "reserved" | Add it, with who and until when | 8 |
| G21 | `admission` | No kind, discharge decision time, or how the patient left | Add them | 8, 11 |
| G22 | `patient_account` | One payer for each visit. A change of payer mid-stay, or two payers, has no place | Add `account_payer` with from and to; charges use the payer at their time | 8, 11 |
| G23 | Roles | Nobody can sign a laboratory result | Add Pathologist (result RCUA) and Radiology Technician (result RCU) | 4, 5 |
| G24 | – | Rules are spread between `billing_rule` and code | Add `setting`, with history | B |
| G25 | `doctor_fee` | No registration number for the doctor anywhere | Add `doctor_profile` | B |

G3, G4, G6, G7, G10, G14 and G15 are not Wave 1 tables; they are explained in parts 1 and 2.

# Questions left for the owner

Everything else now has a starting value in Part A. These three cannot be guessed:

1. **May the Wave 1 tables be built, with the changes above?**
2. Who is the accountant who will confirm tax rates and bill numbering before real use?
3. Which senior doctor will check the medicine warnings before real use?
