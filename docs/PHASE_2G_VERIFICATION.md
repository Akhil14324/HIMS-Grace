# Step 2g: appointments, queues, visits and encounters

**Status: implemented; automated checks passed; manual verification reported as passed by the
project owner on 2026-12-25.** The permission decisions below (G1-G6) are still awaiting approval.
Step 2f's manual verification is still pending. Fictional data only.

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
| Check-in | Only on the day of the appointment |
| Tokens | Per department per day. Default prefix is the department code; change it under Doctor availability |
| Visit reuse | A second arrival the same day joins the open visit and adds an encounter |
| Ending a visit | "Also end the visit" on completing a consultation, or "End visit" on the visit page |
| Leave | Applies in every branch. Existing bookings are counted and left for the desk to move |

## Permission decisions needing approval

The approved role matrix is unchanged. It has no "queue" or "availability" entry, so these were
mapped onto existing permissions, choosing the narrower option each time.

| # | What was built | Question |
| --- | --- | --- |
| G1 | Check-in creates a **planned encounter**, which opens the patient to that department's doctors and nurses. Reception cannot read or change it | Is arrival the right moment to grant this access? |
| G2 | Calling, holding and cancelling queue places needs `visit` update: **Doctor and Nurse only** | Should Reception also call patients and cancel a check-in? |
| G3 | Priority needs `encounter` update: Doctor and Nurse | Is Nurse triage correct? |
| G4 | Consultation times and token rules need `organisation` update: Super Admin and Hospital Admin | Should doctors or department managers set their own? |
| G5 | Clinicians see their department's future bookings **without patient name or ID** until the patient arrives | Should a booked doctor see who is coming? |
| G6 | Starting and completing a consultation needs `encounter` approve: Doctor only. Extra encounters only in one's own department | Confirm; cross-department routing comes with referrals |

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
| 9 | Reception | Appointments → Queue | Both patients; no action buttons |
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

66 unit, 123 database and 33 browser tests; lint, type check, production build; `npm audit`: 0
vulnerabilities. The journey test covers menus, booking, check-in, walk-in, queue, consultation and
a 375-pixel width. A `pg` deprecation warning appears during tests; it is raised inside Prisma's
transaction handling and does not affect results today.

## Database changes

Two migrations: `20261225000000_phase2g_statuses` (new status values) and
`20261225000100_phase2g_appointments`. Applied to the local database. A hosted database needs
`npm run db:migrate` before this version runs on it.

- New tables: `doctor_schedule`, `doctor_leave`, `queue_setting`, `appointment_event`,
  `encounter_event` (the last two append-only)
- `appointment`: reason, followUpOfId, requestKey
- `visit`: departmentId, providerId, walkIn
- `queue_entry`: encounterId, tokenPrefix, priority, prioritySetById, completedAt
- Rules in the database: no overlapping booking for a doctor or a patient; one queue place per
  appointment and per patient per department per day; closed encounters cannot be changed
