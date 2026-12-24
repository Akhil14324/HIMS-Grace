# Decisions needed before step 2f (patient registration)

**Decided on 2026-12-24: D7 option B and D11 option B** (project owner). Examples use fictional people.

## D7: which fields are mandatory at registration?

**Meaning.** What the desk must record before a Patient ID is issued.

**Why.** Too little creates duplicate and wrong-patient records. Too much holds up care, or makes
staff type made-up values. The database requires only a name today, so step 2f enforces the choice.

| Option | Mandatory | Trade-off |
| --- | --- | --- |
| A. Minimal | Name, sex | Fast; weak duplicate detection |
| **B. Balanced (recommended)** | Given name; sex (including other or unknown); date of birth or age; mobile, or a reason for none; guardian for a child; plus a temporary record for emergencies | Good matching without blocking care |
| C. Full | B plus address and a government or health ID | Better identity; slow, excludes people without documents |

For B also confirm: a child means **under 18**, and ID numbers stay optional (Aadhaar is not collected).

**Example.** Meena Testcase brings her 6-year-old, Ravi. The desk searches first, finds nothing,
enters Ravi's name, sex, age (stored as an estimated date of birth), and Meena as guardian with her
mobile. An unconscious person in casualty gets a temporary record, completed later.

**Impact.** Sets the registration form and validation, duplicate matching (mobile, name, birth
date), appointment reminders, age-based lab ranges and paediatric routing, billing and insurance
details, and consent by a guardian. Loosening a rule later is easy; tightening it leaves older
records incomplete.

## D11: does merging two patient records need a second person?

**Meaning.** Whether the person who spots a duplicate may join the two records alone.

**Why.** A wrong merge shows one patient another's allergies and results.

| Option | How it works | Trade-off |
| --- | --- | --- |
| A. One person | Whoever finds it merges at once | Fast; a mistake takes effect unchecked |
| **B. Second person (recommended)** | Reception or a doctor requests; a different Hospital Admin compares side by side and approves | Safe; the duplicate waits |
| C. Second person only when details differ | Exact matches merge alone | Faster, but twins and shared mobiles look like exact matches |

**Example.** Reception notices "Asha Sample" and "Asha Sampel", both 34, share a mobile. They
request a merge with a reason. The administrator finds different dates of birth and rejects it.

**Impact.** B needs a merge request list and approval screen in 2f, and an administrator at each
hospital who checks it. Under the agreed design, records are linked rather than rewritten, so a
merge can be reversed; approval is refused while the old record has an open visit or task. Lab,
billing and pharmacy read across the linked records, and new activity goes to the surviving ID.
