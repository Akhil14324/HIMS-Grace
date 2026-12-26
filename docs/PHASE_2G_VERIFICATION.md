# Step 2g: appointments, queues, visits and encounters

**Status: implemented; automated checks passed; manually verified by the project owner on
2026-12-25, with known defects (below).** The permission decisions (G1-G6) were approved the same
day; the G2, G5 and G6 changes came after that verification and were checked by hand the same day.
Step 2f was checked by hand on 2026-12-26 (PHASE_2F_VERIFICATION.md). Fictional data only.

## Manual verification record (2026-12-25, local database)

Confirmed by database records: consultation time; booking, confirmation and check-in; walk-in token;
priority, call, recall, hold and back to waiting by the nurse; consultation start and completion with
the visit closed; a second booking; rescheduling and cancellation with history; a linked follow-up;
doctor leave.

On the owner's report only, because viewing a screen leaves no record: the booked time and the leave
day are not offered; the overlapping session is refused; patient record tabs; access denied for the
Super Admin; dashboard counts and phone width; the waiting-room display.

## Known defects

- Nothing closes earlier days' unfinished work **automatically**; by the owner's decision
  (2026-12-26) staff close it. Until they do, an unfinished encounter keeps the department's access
  to that patient

Fixed on 2026-12-25 after the manual verification; automated tests cover each. Checked by hand on
2026-12-26: the first from the screen and database records, the other two on the owner's report:

- A second appointment in the same department on the same day took over the first one's token. Its
  check-in is now refused until the earlier place is completed or cancelled
- "Register the patient" on Book appointment and Walk-in led to a missing page
- The queue's status and buttons were off screen in narrow windows. Each place is now stacked there

## What works

- Booking, follow-up, rescheduling, confirmation, cancellation, no-show, arrival, with a history
- Doctor working days, session times, one break per session, slot length, leave
- Day, week and table views with branch, department, doctor, status, date and patient filters
- Walk-ins and check-in: one visit, encounter and token however often it is pressed
- Department queues: call next, call, recall, hold, back to waiting, cancel, priority; a
  tokens-only waiting-room display
- Visits and encounters with their own IDs; start, complete, cancel; several encounters per visit
- Patient record tabs, My Work, OPD, and three real dashboard figures

## Not built

Clinical notes, diagnoses, prescriptions, orders, billing, referrals, admissions, routing between
departments, notifications to patients, and the rest of Doctor Management. Screens do not refresh
themselves: reload to see changes.

## Rules to know

| Rule | Value |
| --- | --- |
| Appointment statuses | Scheduled, Confirmed, Checked in, In progress, Completed, Cancelled, No-show |
| Queue statuses | Waiting, Called, In consultation, On hold, Completed, Cancelled |
| Booking | Today to 180 days ahead, only into free times |
| Check-in | Only on the day of the appointment. One open place per patient and department |
| Tokens | Per department per day. Default prefix is the department code; change it under Doctor availability |
| Visit reuse | A second arrival the same day joins the open visit and adds an encounter |
| Ending a visit | "Also end the visit" on completing a consultation, or "End visit" on the visit page |
| Leave | Applies in every branch. Existing bookings are counted and left for the desk to move |

## Permission decisions (approved by the project owner, 2026-12-25)

Hospital management has not confirmed them (D5).

| # | Decision | State |
| --- | --- | --- |
| G1 | Check-in creates a **planned encounter**, which opens the patient to that department's doctors and nurses. Reception cannot read or change it | Kept as built |
| G2 | New `queue` permission for Reception, Doctor and Nurse: call, recall, hold, back to waiting, cancel. Cancelling needs a reason. Reception gets no priority or consultation | Built |
| G3 | Priority needs `encounter` update: Doctor and Nurse | Kept as built |
| G4 | Consultation times and token rules need `organisation` update: Super Admin and Hospital Admin | Kept as built |
| G5 | The booked doctor sees the name and Patient ID for their own bookings from today on. The record stays closed until arrival; other clinicians see no name | Built |
| G6 | A colleague in the department takes an encounter over with a reason and becomes its doctor. Only the encounter's doctor can start or complete it | Built |

- Cancelling a waiting place also cancels its planned encounter, so the access given by arrival ends.
  Reception can do this as part of G2
- The appointment reason is visible to the department's doctors and nurses, with or without the name

### Manual checks for G2, G5 and G6 (passed 2026-12-25)

Confirmed by database records: D1 (hold and resume by reception), D2 (cancellation with its reason,
encounter and visit cancelled), D6 (take-over, start and completion). On the owner's report, with
the records showing the underlying state: D1's missing priority control, D2's refusal without a
reason, D3, D4 and D5's missing Start button.

| # | Who | Steps | Expected |
| --- | --- | --- | --- |
| D1 | Reception | Appointments → Queue: Hold, then Back to waiting | Both work; no priority control |
| D2 | Reception | Cancel a waiting place with no reason, then with one | Refused without a reason; then Cancelled |
| D3 | Doctor | Appointments: open a booking made with you for a later day | Name and Patient ID; no record link |
| D4 | Nurse | Open the same booking | "Patient not open to your role" |
| D5 | Second doctor, same department | Queue → the first doctor's patient → Encounter | No Start button; Take over asks for a reason |
| D6 | Second doctor | Take over, then Start and Complete | History shows who it was taken from and why |

D5 and D6 need a second Doctor account in the same department, created and approved as below.

## Set up accounts (once)

Your local database holds `ADMIN001` (Super Admin) and `RECEPTION01` (Receptionist, City Centre).
Start the app with `npm run dev`, then at http://localhost:3000/administration/users:

1. As `ADMIN001`, create a **Hospital Admin** account for **Lakeview Demo Hospital**.
2. As `ADMIN001`, create a **Doctor** account: role Doctor, branch City Centre, a department
   (for example Paediatrics). Create a **Nurse** the same way, same department.
3. Sign in as the Hospital Admin (private window; change the password, set up two-step
   verification) and **approve** both clinical roles.
4. Sign in as the doctor and the nurse once, change their passwords, set up two-step verification.

## Manual verification

Use fictional patients such as "Priya Testcase". Pick a time when the consultation session you add
still has free times later today.

| # | Who | Steps | Expected |
| --- | --- | --- | --- |
| 1 | Hospital Admin | Appointments → Doctor availability. Add a session for the doctor: today's weekday, covering the next hours, a break, 15 minutes | Listed under Weekly consultation times |
| 2 | Hospital Admin | Add the same session again | "That overlaps another session of this doctor" |
| 3 | Reception | Dashboard → Book appointment → find the patient → department, doctor, today → Show free times | Break times are missing |
| 4 | Reception | Book a time with a reason | Appointment number `A26-…`, status Scheduled |
| 5 | Reception | Book another patient: same doctor and day | The booked time is not offered |
| 6 | Reception | Confirm, then Reschedule to another free time today | History lists each change |
| 7 | Reception | Check in | Status Checked in |
| 8 | Reception | Appointments → Walk-in → a second patient → same department → Check in and issue token; press it again | A token; then "Already in the queue" with the same token |
| 9 | Reception | Appointments → Queue | Both patients; reception has queue buttons but no priority |
| 10 | Nurse | Queue: set the walk-in to Urgent, choose the department → Call next | The urgent token is Called |
| 11 | Nurse | Recall, Hold, Back to waiting; open the Waiting-room display | Statuses change; the display shows tokens only |
| 12 | Doctor | My Work → open the checked-in patient's encounter → Start, then Complete | Queue Completed, appointment Completed, visit Completed |
| 13 | Doctor | Look at the completed encounter | No buttons; "closed and cannot be changed" |
| 14 | Reception | Patient record → Appointments and Visits tabs | History with `V26-…`; no encounters for Reception |
| 15 | Reception | Book a follow-up from the completed appointment; then cancel it | Linked to the earlier one; cancelled with the reason |
| 16 | Hospital Admin | Record leave for the doctor tomorrow; Reception tries to book tomorrow | No free time |
| 17 | `ADMIN001` | Open Appointments | Access denied (no patient access), with a link to Doctor availability |
| 18 | Any | Dashboard; then narrow the window to phone width on the queue and appointments | Figures match; pages fit, wide tables scroll inside |

## Screens

| Screen | URL | Who |
| --- | --- | --- |
| Appointments | http://localhost:3000/appointments | Reception, Doctor, Nurse, Hospital Admin |
| Book | http://localhost:3000/appointments/new | Reception |
| Walk-in | http://localhost:3000/appointments/walk-in | Reception (a doctor only for a patient already under their care) |
| Queue | http://localhost:3000/appointments/queue | Anyone with visit access |
| Waiting-room display | from the queue, after choosing a department | Same |
| Doctor availability | http://localhost:3000/appointments/availability | Super Admin, Hospital Admin |
| OPD | http://localhost:3000/opd | Doctor, Nurse |
| My Work | http://localhost:3000/my-work | Everyone; content follows the role |
| Dashboard | http://localhost:3000/dashboard | Everyone |

## Automated checks (2026-12-25)

66 unit, 127 database and 33 browser tests (run again before the push). The browser test time limit
was raised from 30 to 90 seconds after sign-in journeys timed out on a busy machine; lint, type check, production build; `npm audit`: 0
vulnerabilities. The journey test covers menus, booking, check-in, walk-in, queue, consultation and
a 375-pixel width. A `pg` deprecation warning appears during tests; it is raised inside Prisma's
transaction handling and does not affect results today.

## Database changes

Three migrations: `20261225000000_phase2g_statuses` (new status values),
`20261225000100_phase2g_appointments` and `20261225000200_phase2g_decisions` (cancel reason and
take-over note). Applied to the local database. A hosted database needs
`npm run db:migrate` and `npm run db:bootstrap` before this version serves users; see
[BACKEND_SETUP.md](BACKEND_SETUP.md#upgrading-to-step-2g).

- New tables: `doctor_schedule`, `doctor_leave`, `queue_setting`, `appointment_event`,
  `encounter_event` (the last two append-only)
- `appointment`: reason, followUpOfId, requestKey
- `visit`: departmentId, providerId, walkIn
- `queue_entry`: encounterId, tokenPrefix, priority, prioritySetById, completedAt
- Rules in the database: no overlapping booking for a doctor or a patient; one queue place per
  appointment and per patient per department per day; closed encounters cannot be changed

## Earlier days (built 2026-12-26, checked by hand the same day)

**Appointments → Earlier days** (`/appointments/earlier`) lists unfinished work from before today in
the chosen branch. Each item needs a reason, and each person can only do what their role allows today.

| Item | Who | Closes as |
| --- | --- | --- |
| Appointment never arrived | Reception | No-show or Cancelled |
| Queue place not yet seen | Reception, Doctor, Nurse | Cancelled, with its planned encounter |
| Planned encounter with no queue place | Doctor, Nurse | Cancelled |
| Consultation under way | Its doctor, or a colleague after taking it over | Completed, ending the visit |
| Visit left open | Doctor, Nurse | Ended |

The reason is asked on this screen. Completing a consultation from the encounter page works as
before. Each list shows at most 200 items.

| # | As | Do | Expect |
| --- | --- | --- | --- |
| E1 | `RECEPTION01` | Open Earlier days; close the old appointment as No-show without a reason, then with one | Refused without; then it leaves the list and its history shows the reason |
| E2 | `DOCTOR01` | Open Earlier days | Only their own department's items; today's work is not listed |

Both passed on 2026-12-26: E1 confirmed by the database record (the refusal without a reason on the
owner's report), E2 on the owner's report. The other kinds of item (queue place, encounter, visit) are
covered by automated tests only.
