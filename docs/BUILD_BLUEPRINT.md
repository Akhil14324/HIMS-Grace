# Build blueprint

**Approved by the project owner on 2026-12-27.** This is the working copy for people and agents in this
repository. Goal: everything the older .NET system does, on this code, with a modern interface.

## Decisions

| # | Decision |
| --- | --- |
| B1 | One web app for computers, tablets and phones. No Electron or Tauri main app |
| B2 | A hospital runs it on two servers in the building, with an encrypted cloud copy. The app must also run in the cloud unchanged |
| B3 | No offline mode on devices. Without the server a screen says "Not connected" and cannot save |
| B4 | Prices and billing before clinical departments |
| B5 | Second-layer features wait for the core: print designer, waiting-room TV extras, management summary, prescription languages, staff messages, patient app, online payment |
| B6 | Keep this modular monolith: Next.js, Prisma, PostgreSQL |
| B7 | Uptime goal 99.9% |
| B8 | Shared core first, then modules in parallel |
| B9 | Anything a hospital could want different is a setting an administrator changes on a screen: names, prices, fees, rules, access, layouts. Passwords are reset, never shown. Finished bills and signed records are corrected by a new record, never overwritten (owner, 2026-12-26; list in [MODULE_DATA_SPEC.md](MODULE_DATA_SPEC.md), Part B) |

## Core rules

**Orders.** `service_request` stays the order for tests, scans and procedures. Prescriptions are separate.
Doses are stored as choices, never only as text. Signed results, reports and notes are never
overwritten: a correction is a new version with a reason.

**Money.** Exact decimals. A price belongs to a service, payer, branch and period, and periods cannot
overlap. A charge copies its price and names its source; one source is charged once. An issued bill does
not change. Payments, refunds, concessions and cancellations are their own records. Every money report
reads these records.

**Stock.** Every change is a permanent movement by store and batch. The balance changes in the same
transaction and cannot go below zero. Expired batches cannot be sold.

**Beds.** The database refuses two patients in one bed at the same time.

**Between modules.** What must be true together happens in one transaction, through the other module's
service. What may follow a moment later (screen refresh, messages) goes through `outbox_event`.

**Saving.** No optimistic screens. "Saved" appears only after the commit. Every create carries an
idempotency key, so pressing twice returns the first result.

## Speed targets

Server time for 95 of 100 requests, 150 staff active, several years of fictional data. Goals, not results.

| Action | Target |
| --- | --- |
| Find a patient | 0.3 s |
| Open a queue, bed board or patient page | 0.5 s |
| Save an order, sale, payment or result | 0.5 s |
| Open a bill with 500 lines | 1 s |
| A change appears on other screens | 2 s |
| One month's collection report | 3 s |

## Waves

Waves 0 to 3 are built (2026-12-27); see [PROGRESS.md](PROGRESS.md).

| Wave | Work | Finished when |
| --- | --- | --- |
| 0 | Local database and tests, known problems, routing screen, split schema | The full existing test suite passes |
| 1 | Prices, payers, accounts, bills, payments, approvals, cashier sessions; items, batches, stock; beds; live updates; worker; print templates; administrator settings screen; shared screen parts | A charge, a sale and a bed stay work; tests prove no double billing, negative stock or shared bed |
| 2A | Counter billing, vitals, notes, diagnosis, prescription | Walk-in to printed prescription |
| 2B | Laboratory and radiology | Order to signed report |
| 2C | Stores and pharmacy | Goods received to billed sale, by batch |
| 2D | Admission, bed board, nursing, theatre posting and notes, advances | The running bill is right after a transfer |
| 3 | Packages, discharge, final bill, reports | The full patient journey passes |
| 4 | Security review, speed and failure tests, demonstration data | No serious finding open |
| 5 | Second layer (B5) | Each approved separately |

The journey test: a fictional patient registers, pays, sees a doctor, has a blood test and an X-ray, buys
medicine, is admitted, changes beds, has surgery, returns medicine, gets a concession and goes home. The
bill, stock, bed and cashier totals must agree.

## Rules for agents working in parallel

- One branch, one checkout and one `_test` database each. Change only your module folders, pages and
  schema file. At most two at a time on an 8 GB computer.
- The core is closed. If you need a core change, stop and ask the lead.
- The lead orders the migrations, merges one branch at a time and reruns every test.
- Tests cover normal use, a refused user, a double press and two people editing at once.
- Never invent a hospital rule. Make it a setting and list the question.
- Fictional data only. Nothing from the older system's videos or notes goes into code, tests or prompts.

## Demonstration values until the hospital answers

| Rule | Value |
| --- | --- |
| Concession limits | Cashier 0%, billing head 10%, administrator above that |
| Free follow-up | One visit within 7 days, same doctor |
| Doctor's share | 50% of the consultation fee |
| Bed day | Each 24 hours from admission; a part day counts in full |
| Tax | Set per item; pharmacy has its own bill series |

They are settings, labelled as demonstration values, and must be replaced before real use.
