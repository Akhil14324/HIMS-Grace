# HIMS master handoff

Written on 26 December 2026; brought up to date on 27 December 2026. For what is built now, trust
[PROGRESS.md](PROGRESS.md).

## Start here

The new HIMS has a solid front desk and security base, but none of the money, clinical, lab, pharmacy, inventory or in-patient work that the old system does. The goal is everything the old system does, on the new code, with a modern interface.

|  | Old system | New system |
| --- | --- | --- |
| Built with | ASP.NET WebForms, C#, SQL | Next.js 16, React 19, TypeScript, Prisma 7, PostgreSQL 18 |
| Strength | Every department is covered, and every charge reaches the bill | Permissions, audit trail, duplicate checks, queues, department routing |
| Weakness | Slow pages, pop-up windows | Most departments are still placeholders |
| Use it as | The list of what to build | The code you work in |

**The main planning decision.** The old system takes money at the first counter, and every later step depends on prices and bills. The project owner approved building prices and billing next, on 27 December 2026.

**How sure this is.** The old-system sections come from 12 demo videos (about 108 minutes) and 20 pages of handwritten notes. Screens were read from the video picture. The spoken Telugu-English commentary is not covered: automatic transcription gave unusable text. A rule that was only said aloud will be missing, so someone who speaks Telugu should listen to each module’s video before it is built. Items marked *menu only* appeared in a menu but were not opened in the demo. The new-system status was read from the code and project documents on 26 December 2026; its tests were not re-run.

⚠️ **Patient privacy.** Treat the videos and notes as confidential. Keep them and the notes out of Git, chat groups and AI tools that have not been approved. Never copy a name from a video into test data.

## How the old system connects

The old system’s real value is that staff enter something once and the next department sees it, and the charge follows the patient to the bill.

*Diagram: Every department posts its charges to one bill (old system · how the departments connect)*

Masters: prices, payers, doctors, tests, items, surgeries, users\
Registration · Creates the patient number\
OP consultation · Doctor, payer, fee, receipt\
Doctor (EMR) · Notes, tests, medicines\
Admission · Ward, bed, doctors, payer\
Nursing station · Raises what doctors order\
Lab and radiology · Sample, result, sign-off\
Stores · Goods in, issues, returns\
Pharmacy · Sales, indents, returns\
Operation theatre · Rent, surgeon, package\
Bill: OP receipts and IP discharge bill · Less advances, credit, concession and dues\
Scroll (cash collection) and other reports

| When this happens | This must follow | Main screen in the old system |
| --- | --- | --- |
| A test, item, surgery or doctor is set up with a price | Every counter offers it at the right price for that payer | Masters |
| A patient is registered | The same patient number works in every department | Patient Registration |
| A consultation is billed | The patient appears in that doctor’s waiting list | OP Consultation, then EMR |
| The doctor completes the consultation | Prescription prints; tests and medicines are ready to bill | EMR |
| Lab or X-ray is billed | The order appears in sample collection or the radiology list | Lab Requisition |
| A result is authorised | The report can be printed; the order can no longer be cancelled | Report Authorization |
| Goods are received (GRN) | Batch, expiry, cost and MRP become sellable stock | Direct GRN |
| A patient is admitted | The bed shows as occupied and bed charges start | IP Admission, Nursing Station |
| A nurse raises a drug indent | It appears in the pharmacy; issuing it cuts stock and adds the charge | IP Pharmacy Indents |
| A bed, doctor or payer changes | Charges follow the change from that time | Bed Transfer, Doctor Change, Change Payer |
| Surgery is posted | Theatre rent, surgeon, anaesthesia or package reach the bill | Surgery Posting |
| The patient is discharged | All charges, less advances and dues, form one bill; the bed is freed | Discharge Bill |
| Any money is taken or returned | It appears in the cashier’s scroll | Master and User Scroll |

Two links still need confirming, because the demo did not prove them: whether tests and medicines typed in the EMR fill the lab and pharmacy screens automatically, and whether a bed is freed by billing or by a separate step. Build both as automatic links in the new system.

## The old system, module by module

The old system has 11 top menus: Masters, Out Patient, Lab, Radiology, Inventory, Pharmacy, In Patient, Reports, Medical Records, Admin and EMR. A side list gives shortcuts to common screens. Doctors see a shorter menu.

Video references look like `130323 @ 5:12`: the last six digits of the video file name, then the time.

### Masters (setup lists)

Masters come first. Nothing can be billed until its price exists here.

| Screen | What it holds | Video |
| --- | --- | --- |
| Investigations and services | Name, department, sample type and count, service type, result template (number or text), duration, bill heading, whether the rate is fixed or quantity can change, active. Price rows per payer type, each with start date, charge and doctor’s share | 130323 @ 0:08; 144055 @ 4:00 |
| Lab master | Parameter Master and Lab Template: the lines on a report | *menu only* |
| Users | Accounts and access | *menu only* |
| Doctors | Fees for OP and IP by consultation type and visit number, free visits, doctor’s share (from the notes) | *menu only* |
| Companies (payers) | Insurance, credit company or paying company; whether OP, IP and pharmacy are allowed and at what %; IP consultations per day; policy | 130323 @ 0:56 |
| Vendors, item categories, items | Item: category, unit, generic name, pack size, HSN code, GST rates, minimum quantity, manufacturer; flags for expiry, antibiotic, high risk, needs approval, discount allowed | 130323 @ 2:40 |
| Surgeries | Department, anaesthesia type, price by date, package yes/no, package days | 130323 @ 3:12 |
| Packages | Surgery packages; investigation packages (one name, many tests) | 130323 @ 4:00 |
| Referrals | Referring doctor or hospital, contact details, active | 130323 @ 4:48 |

### Out Patient

| Screen | What it does | Video |
| --- | --- | --- |
| Patient Registration | Title, name, age or date of birth, gender, guardian and relation, village, mandal, district, state, mobile, email. Creates the patient number | 130323 @ 7:12 |
| OP Consultation | Picks department, doctor, consultation, case and visit type; VIP and confidential flags; referral; payer details; concession and due, each with an authoriser and % or amount; payment. Prints a receipt and OP card | 130323 @ 7:44 |
| Lab Requisition | Bills lab and radiology tests with quantity, rate and discount | 130323 @ 20:32 |
| OP and lab due collection | Takes money still owed | 141815 @ 7:12 |
| Cancellations | Cancels OP or lab bills | 133000 @ 1:28 |
| Duplicate bills | Reprints receipts and OP cards | 133000 @ 2:40 |
| Other transactions | Money paid out or taken that is not a patient bill, such as an on-call doctor | 133000 @ 2:48 |

Payer details cover company, reference letter and dates, employee and relation, agreed discount and credit amount.

### EMR (doctor’s screen)

Video: 130323 @ 12:16 to 18:56.

- **Dashboard:** today’s patients as cards with token, Waiting or Completed, visit and history.
- **Notes:** vitals (including SpO2 and weight), chief complaint, present illness, past, surgical, drug, allergy, family and social history, general and systemic examination.
- **Orders:** tests with priority; medicines with dose, morning/afternoon/evening/night, days, route, before or after food, instructions.
- **Plan:** provisional and final diagnosis (more than one), treatment plan, advice, follow-up date.
- **Actions:** Copy Previous Visit, Save Draft, Complete Consultation, Print prescription as PDF.

### Laboratory

Each order moves through fixed steps, and its colour shows where it is.

1. **Billed** (no colour).
2. **Sample collected, then acknowledged** by the lab (orange). 133000 @ 6:16
3. **Result entered** (green): value, high/low flag, unit, normal range, method, comments. 133000 @ 6:48
4. **Authorised** (blue), then printed on the hospital letterhead. 133000 @ 7:52 and 9:20

The Report Status screen is the lab’s work list, with filters for patient, bill, date, department, test and status.

### Radiology

The steps match the lab: acknowledge, write the report, authorise with a named doctor. The radiologist types or dictates rough findings, and **Generate Report** uses AI to arrange them into clinical history, technique, findings and impression. Images are not stored. Video: 134034 @ 1:04; 134226 @ 0:08.

### Inventory

| Screen | What it does | Video |
| --- | --- | --- |
| Direct GRN | Records a delivery: vendor, invoice, and per item batch, expiry, pack, received and free quantity, price, discount, GST and MRP | 134226 @ 1:52 |
| GRN Edit | Full or partial cancellation with a reason | 134226 @ 3:28 |
| Department requisition and issue | A department asks; the store issues. Direct issue also exists | 134226 @ 4:08; 134901 @ 0:32 |
| Returns | Department to store, and store to vendor | 134901 @ 5:04 |
| Reports | GRN, GRN summary, current stock, previous purchases, department issues | 134901 @ 1:04 |

### Pharmacy

| Screen | What it does | Video |
| --- | --- | --- |
| Sales | OP or IP sale; the batch picker shows stock, expiry and price | 134901 @ 6:16 |
| Sale returns | Return against a bill, as refund or credit | 134901 @ 8:40 |
| IP indents | Ward requests waiting to be issued | 134901 @ 9:12 |
| Consumables posting | Adds used consumables to a patient | 134901 @ 12:08 |
| Due collections, duplicate bills | Money owed by bill; reprints | 134901 @ 13:44 |

### In Patient

| Screen | What it does | Video |
| --- | --- | --- |
| Admission | Payer, credit limit, eligible bed, case type, ward and bed (from a list of vacant beds), attendant, main and second doctor, diagnosis. Prints the admission form | 134901 @ 15:36 |
| Nursing Station | A card per bed, with a menu: bed transfer, investigation, pharmacy, pharmacy return, services, discharge intimation | 134901 @ 9:28; 143108 @ 1:20 |
| Drug indent | Ward asks the pharmacy for medicines | 134901 @ 10:00 |
| IP lab and service requisition | Orders tests, or services such as oxygen by the hour or day | 134901 @ 18:40 and 21:44 |
| IP lab and service cancellation | Cancels with a reason and refund | 134901 @ 24:16 |
| Bed transfer | New bed with date and time; keeps the history and length of each stay | 143108 @ 2:08 |
| Cross consultation, doctor change | Bills a visiting specialist; changes the main or second doctor | 134901 @ 24:56 |
| Payments | Advance payment; advance refund, IP due collection and duplicate bills (*menu only*) | 134901 @ 26:56 |
| Consultation posting, hospital bill | Purpose not shown | *menu only* |

### Operation theatre

- **Surgery Posting:** theatre, date, start and end time, rent, anaesthesia type, doctor and fee, one or more surgeries and surgeons. A package can count its days from admission, from surgery, or from the day before surgery. Video: 141815 @ 1:04.
- **OT Notes:** team, pre-operative diagnosis, procedure and transfusion consent, medical clearance, operation details, implants, specimen, findings, procedure, post-operative diagnosis, start and finish time. Video: 141815 @ 4:56.
- **Package Configuration:** decides which charges fall inside a patient’s package. Video: 141815 @ 6:40.

### Discharge

- **Discharge Summary:** diagnosis, management, complaints, history, examination, course in hospital, condition at discharge, medicines, advice, review date, when and how to get urgent care, ICD code, delivery details. Can print as provisional. Video: 134901 @ 28:00.
- **Final bill:** nine headings, each opening to its details: admission and records, bed, consultation, cross consultation, investigation, service, pharmacy, consumables, surgery. Bed charges split into bed, duty doctor and nursing. Video: 142704 @ 0:16.
- **Settling it:** shows unpaid pharmacy and lab amounts, advances, credit, concession and balance. Buttons: Change Payer, Bill Close, Discharge, Print, Detailed Print. Video: 142821 @ 1:20.
- **Discharge Revoke** (*menu only*): the notes allow it on the same day only.

### Reports

| Group | Reports | Video |
| --- | --- | --- |
| OP | Consultations by date, department and doctor | 143108 @ 4:00 |
| IP | Current admissions by ward; admissions and discharges with outcome and amounts | 143108 @ 5:04 |
| Pharmacy | Sales with GST, sales by company, opening and closing stock, profit | 143108 @ 7:28; 144055 @ 0:56 |
| Lab | Investigations and services by payer, department, doctor and test; consolidated | 144055 @ 3:36 |
| Scroll (collections) | Master, by user, other transactions, concessions and dues, cancelled bills; totals by user, type, day, month, year and patient type | 144055 @ 6:00 |
| MIS, Medical Records | Contents not shown | *menu only* |

## Where we stand

Phases 1 and 2a to 2i are built. **Partial** means working screens exist but not everything the old system does. **Placeholder** means the menu item opens a page that does nothing yet. **Missing** means there is no screen at all.

| Old feature | New system | What is missing |
| --- | --- | --- |
| Users and access | Built | Hospital management has not confirmed the role table |
| Hospital, branches, departments | Built | Nothing major |
| Service list | Partial | Prices, payer rates, doctor’s share, sample and result settings |
| Doctor master | Partial | Consultation times and leave exist; fees and shares do not |
| Company, vendor, item, surgery, package, referral masters | Missing | All of it |
| Patient registration | Partial | Works, with duplicate checks, merge, consent and ID card. Village, mandal and district are not separate fields; no referral, VIP or confidential flag |
| OP consultation desk | Partial | Booking, walk-in, token and queue work. Payer choice, fee, payment, receipt and OP card do not |
| Doctor’s EMR | Partial | Visits start and complete; allergies and conditions are kept. No vitals, notes, diagnosis, prescription or follow-up |
| Asking another department for work | Partial | Requests reach the right department, with accept, hold and complete. No prices, no results |
| Laboratory | Placeholder | All of it |
| Radiology | Placeholder | All of it |
| Inventory and stores | Placeholder | All of it |
| Pharmacy | Placeholder | All of it |
| Billing, dues, concessions, refunds | Placeholder | All of it |
| Insurance and credit companies | Placeholder | A patient’s policy can be recorded, but it affects nothing yet |
| Admission, beds, nursing station | Placeholder | All of it. Wards and rooms can be stored, but beds cannot |
| Operation theatre | Placeholder | A theatre request can be routed; no posting or notes |
| Discharge summary and final bill | Missing | All of it |
| Reports and scroll | Placeholder | The dashboard shows only visit and queue counts |
| Medical records | Missing | All of it |
| Notifications | Placeholder | The bell shows demo items; no SMS or WhatsApp |

**Already better than the old system:** two-step sign-in and passkeys, access limited by place and department, a full audit trail, emergency access with review, duplicate-patient merging, consent records, several branches, bookings and waiting-room display.

## What to build, in order

Build prices and billing first, then follow the patient: out-patient, lab, stock and pharmacy, in-patient, reports. How it will be built, and which parts run in parallel, is in the approved [build blueprint](BUILD_BLUEPRINT.md).

| Step | Build | Done when |
| --- | --- | --- |
| 1 | Prices and payers: tariffs by payer and start date, doctor fees and shares, companies, referrals, packages | Any service returns one correct price for a payer and date, and old bills keep their old price |
| 2 | Billing core: bill, receipt, part payment, due, concession, refund, cancellation, cashier close | Totals always balance; every concession and refund has an approver; nothing is deleted |
| 3 | OP counter: payer, fee, payment, receipt and OP card in the check-in flow; remaining registration fields | Reception registers, bills and queues a walk-in on one screen |
| 4 | EMR and prescription: vitals, notes, diagnosis, tests, medicines, follow-up, copy last visit, PDF | A doctor finishes a visit without paper, and orders reach billing without retyping |
| 5 | Laboratory: sample, acknowledge, result, authorise, letterhead report | One order goes from doctor to printed report; high and low values are flagged; authorised results can only be amended, with history |
| 6 | Radiology: work list, report editor, AI drafting, authorisation | A named radiologist must review and sign every report, including AI drafts |
| 7 | Inventory: vendors, items, GRN, batches, requisition, issue, returns, near-expiry | Stock always equals receipts less issues, by batch and store |
| 8 | Pharmacy: OP and IP sales, returns, dues, indents, consumables | A sale cuts the right batch, blocks expired stock and creates the bill |
| 9 | In-patient: admission, bed board, transfers, nursing station, indents, services, advances | Two patients can never hold one bed; every ward action appears on the running bill |
| 10 | Theatre: posting, packages, notes | Package patients are billed once for what the package covers |
| 11 | Discharge: summary, clearances, final bill, same-day revoke | The final bill equals the sum of all department charges less payments, and the bed is freed |
| 12 | Reports: scroll, dues, sales, GST, profit, lab, admissions, MIS | Each total can be opened down to the bills behind it, and two reports for the same dates agree |
| 13 | Connections: WhatsApp and SMS, Tally, invoice photo to GRN, lab machines, PACS | Each is agreed separately; the HIMS keeps working when one is down |

Steps 1 and 2 come first because steps 3 to 11 all create charges. Basic collection reports should arrive with step 2, since cashiers need them from the first day.

### Wanted, but beyond what the demo showed

These come from the handwritten notes.

- Photograph a supplier invoice, let AI fill in the GRN, then correct it by hand.
- Import setup lists from Excel.
- Lab reports and messages to referring doctors by WhatsApp; SMS needs DLT registration.
- A visible timer from discharge decision through returns and billing to the patient leaving.
- Approvals inside the system for concessions and dues, instead of a check at month end.
- Tally export. Pharmacy as a separate GST-registered company from the hospital.
- Scheme patients such as Arogyasri recorded and stored, without a link to government systems.
- Staff (HR) system: shifts, attendance, biometrics, PF and ESI, staff discounts, staff loans. Treat it as a separate project linked to HIMS.

The notes also list computers, cameras, cabling, power backup and nurse-call equipment. Those are hospital IT purchases, not part of this software.

### Second layer: after the core works

The owner wants these features too, but only once the core hospital software works. The last column is what the core must allow for from the start.

| Feature | Today | Allow for this in the core |
| --- | --- | --- |
| Waiting-room TV: token calls, health tips, announcements | A tokens-only display is built | Live queue updates; never show patient names |
| Patient app with the hospital’s name, logo and colours: bookings, prescriptions | Missing | Patient sign-in kept separate from staff; logo and colours stored per hospital |
| Prescriptions in Indian languages | Missing | Patient’s preferred language; dose and timing stored as choices, not free text; translations checked by a person |
| Management dashboard and a morning WhatsApp summary | Dashboard shows visit and queue counts only | One source for all totals; the message carries totals, never patient details |
| Designer for prescriptions, bills and certificates | Missing | One shared print template system; AI may draft, a doctor signs, every certificate is numbered |
| Online payments, such as Razorpay | Missing | A payment counts only when the provider confirms it to the server |
| Staff messages about a patient | Missing | Messages attached to the patient record, with the same access rules and audit |

Complete OPD and IPD, and pharmacy and lab billing, are part of the core steps above.

## Modern UI: keep, change, avoid

Keep the old system’s information and steps, not its screens. Staff should do the same job with fewer pages, no pop-up windows and no retyping.

| Old way | New way |
| --- | --- |
| Search for the patient again on every screen | One patient page with a fixed header (name, age, number, allergies, payer, balance) and tabs for visits, orders, bills and documents |
| Long forms with every field showing | Essentials first; payer, concession and due open only when needed |
| Pop-up windows for search, beds and stores | Side panels and search boxes in the page; the store is remembered per user |
| Three-level hover menus | The existing sidebar, showing only what the role can use, plus search for patients and screens |
| Lab colours alone | Keep the colours and add a word and icon, so they also work in print and for colour-blind staff |
| Bed cards in a long scroll | A bed board by ward: vacant, occupied, being cleaned, reserved, discharge planned |
| Separate reprint screens | A Reprint button on the bill itself, marked Duplicate and recorded |
| Wide report tables | Filters, totals on top, click through to bills, Excel and PDF export |

**Keep as they are:** Copy Previous Visit, the batch picker with expiry and stock, the bill grouped by department, colour-coded lab status, the per-bed action menu, and AI drafting of radiology reports with a doctor’s sign-off.

Counters work under pressure: every billing screen should be usable by keyboard alone and show only the data asked for. The notes put it as “no load on open, load on click”.

### Do not copy these from the old system

| Problem | Rule for the new system |
| --- | --- |
| A concession names an authoriser, but no approval step was shown | The approver confirms from their own account, and it is recorded |
| A date-format error reached the user during the demo | Validate input and show a plain message |
| A pharmacy report failed with a database login error | Test every report, and handle failures cleanly |
| Two collection summaries for the same dates showed different totals | One source of figures for all money reports; test that they agree |
| AI turns findings into a report | Label it as a draft and require sign-off. Send no patient details to an outside AI service without the owner’s approval |

## Intern guide

Read first, set up second, and make one small fix before starting a module.

### Read in this order

1. This document.
2. `CLAUDE.md`: the owner’s rules and how a request moves through the code.
3. `docs/PROGRESS.md`: what is really built.
4. `docs/ARCHITECTURE.md` and `docs/AUTHORIZATION.md`. Parts of the first are out of date; the code wins.

### Set up

You need Node.js 22.18 or later (or 24.11+, 26+) and PostgreSQL 18.

1. Run `npm install`.
2. Create the databases and `.env`. Use the script for your system in the [README](../README.md).
3. Run `npm run db:migrate`, then `npm run db:seed`.
4. Run `npm run auth:env`, then `npm run auth:create-admin`.
5. Run `npm run dev` and open `http://localhost:3000`.
6. Create a Receptionist and a Doctor under Administration. The Super Admin cannot open patients, by design.

### Rules that cannot be broken

- Work on your own computer only. Do not connect to the hosted database. A push to `main` can update the live demonstration.
- Never use real patient information. Test data must be obviously fictional.
- Never put passwords or keys in code.
- Follow the waves in the build blueprint, and label unfinished screens honestly.
- Never edit a database migration that has been applied; add a new one.
- Never delete medical or money records. Cancel or reverse them, with a reason.

### How to build any feature

1. Watch the old screen at the video time given above, and list its fields and buttons.
2. Write one page: who uses it, what goes in, what comes out, which department sees it next. Get it approved.
3. Add the tables, then the rules in `src/modules/<module>/service.ts`, then the screen.
4. Check permission on the server, and write the audit record in the same transaction.
5. Add tests, including one for someone who should be refused.
6. Run `npm run check`, and `npm run test:e2e` if pages changed.
7. Update `docs/PROGRESS.md` and, if the status changed, the module registry.

### First tasks

- [ ] Get the app running and walk a fictional patient through registration, walk-in, queue and consultation.
- [ ] Watch the OP Consultation and Lab Requisition videos, and list every price, payer and discount field.
- [ ] Read the proposed [Wave 1 tables](WAVE_1_DATA_MODEL.md) and note questions.

## Open questions

The first four hold up steps 1 and 2, so answer those first.

| Question | Who can answer | Blocks |
| --- | --- | --- |
| Who may approve concessions, dues and refunds, and up to what amount? | Hospital management | Step 2 |
| How do free follow-up visits and doctor’s shares work (days, number of visits, amounts)? | Hospital management | Step 1 |
| What GST applies to pharmacy, OP and IP, and is pharmacy a separate company? The notes are unclear | Hospital’s accountant | Step 2 |
| What formats should patient, visit, bill and IP numbers use? | Project owner | Step 2 |
| Do EMR orders fill the lab and pharmacy screens automatically? | Old system’s developer | Step 4 |
| Can we have the old database structure, sample prints, and the price and item lists without patient data? | Old system’s developer | Steps 1 to 7 |
| Will old patients, stock and dues be moved across, or does the new system start fresh? | Project owner | Going live |
| How is a bed day counted (24 hours, midnight, half day)? | Hospital management | Step 9 |
| What is inside each package, and what is billed extra? | Hospital management | Step 10 |
| What do Hospital Bill, Consultation Posting, MIS and Medical Records do? They were not opened | Old system’s developer | Steps 9 to 12 |
| Which AI service writes radiology reports, and is patient data sent to it? | Old system’s developer | Step 6 |
| Is the staff (HR) system part of this project? | Project owner | Planning |

## Video index

The files are in `old hims/videos`, beside the code folder, named `VID_20261126_` plus the number below. The notes are in `old hims/notes`.

| Video | Length | Covers |
| --- | --- | --- |
| 130256 | 0:09 | Blurred; nothing usable |
| 130323 | 23:34 | Masters, registration, OP consultation, EMR, lab requisition. Filmed sideways |
| 132833 | 1:03 | Lab requisition |
| 133000 | 10:28 | Cancellations, duplicate bills, other transactions, full lab process |
| 134034 | 1:46 | X-ray order, acknowledgement, report entry |
| 134226 | 4:48 | AI radiology report, authorisation, GRN, GRN edit, department requisition |
| 134901 | 29:08 | Stores, stock reports, pharmacy, indents, admission, nursing station, IP orders, advances, discharge summary |
| 141815 | 8:38 | Discharge summary, surgery posting, OT notes, admission form reprint, packages |
| 142704 | 1:07 | Final discharge bill |
| 142821 | 2:16 | Final bill print and settlement |
| 143108 | 8:54 | Final bill, nursing station, bed transfer, OP, IP and pharmacy reports |
| 144055 | 15:48 | Pharmacy, lab and scroll reports. The picture stops at 11:14; the last 4½ minutes are sound only and need a listen |
