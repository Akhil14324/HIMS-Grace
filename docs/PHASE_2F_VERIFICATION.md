# Step 2f: patient registration

**Status: implemented; automated checks passed; checked by hand on 2026-12-26; the printed
acknowledgement was checked by browser test, not by hand.** Fictional data only.

## Manual verification record (2026-12-26, local database)

Confirmed by database records: the four wordings approved (1); registration of the child with guardian
and each consent answer including withdrawal (2, 4-7); ID card printed (8); insurance, identifier and
mobile correction (9, 10); the second adult record (11); merge request, approval and reversal (12, 13);
the temporary record with Treatment recorded as Unavailable (14); a search (15).

On the owner's report only, because no record shows it: the refusal without a guardian (3); what the
ID card shows (8); the change history and duplicate warning (10, 11); the Super Admin refusals (17).

**Printed acknowledgement (8):** not opened by hand. A browser test with test-database data shows it
carries only hospital, Patient ID, name, branch and date: no mobile, guardian, allergy or consent. The
rendered page was also looked at.

**Not confirmed one by one:** the list filters and Next/Previous (16) were browsed
with no problem reported, but were not confirmed one by one. Steps 15 and 16 were done as the
Hospital Admin, not as reception.

Found during the check:

- The same allergy can be recorded twice for one patient; nothing prevents a duplicate

Decisions applied: **D7 B** and **D11 B** (PHASE_2F_DECISIONS.md), approved by the project owner.

## Screens (`npm run dev`)

| Screen | URL | Who |
| --- | --- | --- |
| Patient directory and search | http://localhost:3000/patients | Any role with patient access |
| Register | http://localhost:3000/patients/new | Receptionist |
| Patient record (seeded: Asha Sample) | http://localhost:3000/patients/01a2a716-2485-77ce-bae0-5dd3705d8920 | Patient access |
| Merge queue | http://localhost:3000/patients/merges | Hospital Admin |
| ID card | http://localhost:3000/print/patients/01a2a716-2485-77ce-bae0-5dd3705d8920/card | Receptionist, Nurse |
| Acknowledgement | http://localhost:3000/print/patients/01a2a716-2485-77ce-bae0-5dd3705d8920/acknowledgement | Receptionist, Nurse |
| Consent wording | http://localhost:3000/administration/consent | Super Admin, Hospital Admin |
| Dashboard button and header search (Ctrl+K) | http://localhost:3000/dashboard | As above |

Record IDs differ on another computer: open the record from search.

## "Page not found" or "Access denied"

These screens depend on the role you are signed in with. Until 2026-12-24 a role without access got
"Page not found"; it now gets "Access denied" and the role needed. A closed record and a missing one
give the same answer.

## Set up two accounts first

**The Super Admin has no patient access.** Signed in as the Super Admin, Patient Management says "No
access for your role"; that is correct, and nothing else in this guide will work until you sign in as
account A or B. At http://localhost:3000/administration/users, create:

| Account | Role | Note |
| --- | --- | --- |
| A | Receptionist, branch **Main Campus** | Registers, records consent, prints |
| B | Hospital Admin, **Sunrise Demo Hospital** | Approves wording and merges; sets up two-step verification |

Use a private window for each, and change the one-time password at first sign-in.

## Fictional sample patients

| | Adult | Child | Emergency |
| --- | --- | --- | --- |
| Given and family name | Priya Testcase | Ravi Testcase | leave empty |
| Sex, age | female, 34 | male, 6 | leave empty |
| Mobile | 90000 12345 | 90000 54321 | leave empty |
| Guardian | none | Meena Testcase, Mother, 90000 54321 | none |
| Extra | Insurer: Demo Insurance, policy DEMO-001 | Allergy: Fictionomycin | tick Temporary record |

## Start from the sidebar

| Role | Sidebar → Patient Management shows |
| --- | --- |
| Receptionist | Directory with filters and pages, **Register Patient**; open a record to edit, record consent, print or request a merge |
| Hospital Admin | Directory and **Merge requests**; records are read-only, with no printing |
| Super Admin | Why there is no access, and a link to create accounts |

Searches are not put in the address bar, so names and mobile numbers stay out of history and logs.

## Manual test

| # | Who | Do | Expect |
| --- | --- | --- | --- |
| 1 | B | Consent wording: approve all four placeholders | Each shows "In use" |
| 2 | A | Dashboard → Register patient | The registration form opens |
| 3 | A | Register the child without a guardian | Refused; what you typed stays |
| 4 | A | Add the guardian, register | A Patient ID; consent shows "Not recorded" |
| 5 | A | Privacy notice: Received, by Meena. Treatment: Granted, by Meena | Both shown with date and time; "The patient" is not offered |
| 6 | A | Messages: Declined. Insurance: Unavailable with a note, answered by nobody | Shown separately |
| 7 | A | Treatment: Withdrawn, by Meena | "Withdrawn"; history keeps the grant |
| 8 | A | Print ID card, then acknowledgement; choose Save as PDF | Hospital, logo, ID, name, branch, date only |
| 9 | A | Register the adult; add the insurance policy and an identifier | Saved |
| 10 | A | Correct the mobile with a reason; open Change history | Old value shown |
| 11 | A | Register the adult again | Duplicate warning; a reason is needed |
| 12 | A | Give a reason; request a merge into the first ID | Waits for a Hospital Admin |
| 13 | B | Patient Management → Merge requests → approve, then reverse | "Merged", then both records back |
| 14 | A | Register the emergency patient; record Treatment as Unavailable | Saved with no consent needed first |
| 15 | A | Ctrl+K, type `Priya`, choose the result | Her record opens |
| 16 | A | Patient Management: filter by sex, status and branch; use Next and Previous | The list and count follow |
| 17 | Super Admin | Sidebar → Patient Management; dashboard → Register patient | "No access for your role" both times |

## Requirements

| Requirement | Where |
| --- | --- |
| Registration, temporary records, guardians | Built (D7 B) |
| Search, duplicate warnings, unique IDs under parallel use | Built and tested |
| Allergies, history, insurance, identifiers | Built |
| Corrections with change history | Built |
| Merge with second-person approval, reversible | Built (D11 B) |
| Privacy notice and separate consent types; patient or guardian; four answers; date, time, version, staff | Built |
| Consent history and audit; no automatic consent; emergencies not delayed | Built |
| Configurable wording with management approval | Built; **the wording itself is a placeholder** |
| ID card and acknowledgement, print or PDF | Built; **logos are fictional** (`public/logos/<hospital code>.svg` or `.png`) |

## How it behaves

- Reception sees demographics across all branches and hospitals (D1). Doctors and nurses see only
  patients under their care, which needs visits (step 2g).
- Reception records allergies but, under the role matrix, cannot read the entries back.
- Only approved wording can be answered. One approval covers every hospital.
- A guardian must answer for anyone under 18 or of unknown age.
- A merge links records and rewrites nothing. It is refused while the retired record has an open visit
  or task. After a merge, the newest answer for each consent type is the current one.

## Not built, and open for hospital management

- Approved notice and consent wording, and legal review of it (DPDP)
- Uploading a logo from the app; printing consent forms or signatures; photographs
- Editing or removing a contact
- Only reception can create a patient, so an emergency at night needs a receptionist
