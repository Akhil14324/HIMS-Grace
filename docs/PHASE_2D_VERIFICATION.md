# Step 2d verification (2026-12-24)

Self-verification by the author of the code, **not an independent security review**. Matrix:
[ROLE_MATRIX.md](ROLE_MATRIX.md). Local database, fictional data.

## Results

71 database, 25 unit and 21 browser tests, lint, type check, build: passed. `npm audit`: 0.
No secret from `.env` found in tracked, untracked or historical files; `.env` is ignored.

## Defects found and fixed

| Defect | Fix |
| --- | --- |
| The write check let a doctor or nurse change records of any patient in the branch (no write screen existed) | Writes need an existing care relationship |
| The application login could rewrite or back-date an emergency access entry and its review | Database trigger (migration 20261224000200) |
| A closed branch or hospital, or a mismatched department, still granted access | Grants nothing |
| The own-grants list checked no permission | Checked |
| Visit and encounter lists under emergency access were not marked in the audit | Marked |
| Emergency requests for unknown Patient IDs were not audited | Audited |

## Verified

| Requirement | Evidence |
| --- | --- |
| Each role allows exactly its matrix cells | Test reads the tables in PHASE_2_PLAN.md |
| Hospital, branch, department, patient limits | Database tests. Demographics are shared by design (D1) |
| Administrators get no clinical records | Neither admin role has clinical-history, encounter, order or result |
| Server enforcement | No API route handlers. Emergency action called directly: refused signed out and without the role; positive control passed. Every page checks the user |
| Revocation | Role removal applies on the next request; deactivation and idle sessions end |
| Audit cannot be altered by the application | Update, delete, truncate, dropping or disabling triggers all refused |
| Emergency access | Doctor or nurse only; reason 10-500; 4 hours; no self-review; one review; history kept |

## Least-privilege decisions (approved by the project owner, 2026-12-24)

| # | Decision | Applied |
| --- | --- | --- |
| 1 | Reception records allergies and history, does not read them | Yes |
| 2 | Pharmacists read allergies and conditions | Kept |
| 3 | Insurance has no orders or results until claim-linked | Yes |
| 4 | Reception, billing, insurance see only their own or their department's tasks | Yes |
| 5 | Demographics shared across the one organisation | Kept |
| 6 | Radiology sees its own encounters and the referring one | Yes |
| 7 | Planned encounters expire after 7 days, untouched tasks after 90 | Yes |

Hospital management still has to confirm these, the matrix, the care windows, cross-branch history
(D15), and emergency access length and reviewer (D17). Not built, proposed for step 2e: MFA for
clinicians, a second approver for clinical roles, no self-assignment, and a clinical reviewer.

## Compared with the original handoff

The handoff defines no role matrix; this compares its requirements and the people it mentions.

**No role for:** pathologist or lab verifier (technicians cannot approve results), medical records
officer, finance approver for refunds and discounts, admission and bed management, anaesthetist or
theatre coordinator, stores and procurement, and ordinary staff of support departments (only a
Department Manager could work their tasks). Patient portal role is disabled.

**No permissions yet for:** referrals, consent, documents, exports, specimens, admissions and beds, tariffs.

| Handoff security item | Status |
| --- | --- |
| Role and relationship-based access, sessions, audit of denials | Done |
| MFA | Administrators only; recommended for all clinicians |
| Break-glass with reason, logging, review | Done, except notification and a history screen |
| Audit of views, downloads, exports, sharing | Patient, visit, encounter views only; the rest do not exist yet |
| Consent and referral-based sharing, time-limited links | Not built |
| Signed records with amendments | Not built (Phase 4) |
| TLS, encryption at rest, key rotation | Not addressed locally |
| DPDP, ABDM, NABH review | Not done |

## Remaining limitations

- Nobody is notified of emergency access; the outbox row is never processed. No screen for past
  reviews, no overdue escalation, no second clinical reviewer, no limit on the number of uses
- The application login can add false audit entries; the database owner can disable triggers. No
  tamper-evident chain, off-server copy or retention rule
- Work lists, audit reading and the review list (which shows patient names) are not audited; search
  audit keeps a count, not which patients
- A Hospital Admin can see branchless audit entries of staff who also work at another hospital
- **For step 2e:** an administrator who can create users and reset passwords could make or take over
  a doctor account. Needs no self-assignment, a second person for clinical roles, and alerts
- Header search and dashboard show demo data to any signed-in user; demo names are in browser code
- Roles load only through the seed, which refuses production
