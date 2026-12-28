# Wave 1 data model: prices, billing, stock and beds

**Status: approved by the project owner on 2026-12-26 with the changes listed at the end of
[MODULE_DATA_SPEC.md](MODULE_DATA_SPEC.md), and built the same day.** The tables in `prisma/schema/` are the current
truth; the text below is the original proposal. `billing_rule` became rows of `setting`.

It follows [BUILD_BLUEPRINT.md](BUILD_BLUEPRINT.md). These tables are hard to change once departments use
them, so questions 1 to 6 below matter most.

Every table also has an ID, and who created it and when. Tables people edit have a `version`, so two
people cannot overwrite each other. Money is `numeric(12,2)`, quantities `numeric(14,3)`. "Permanent"
means the database refuses changes and deletions.

## Questions to answer first

| # | Question | If there is no answer |
| --- | --- | --- |
| 1 | The old payer screen has a percentage each for OP, IP and pharmacy. Is it the discount agreed with the payer, or the part the payer pays? | Two separate settings: agreed discount, and payer's share |
| 2 | Do prices differ between branches of one hospital? | One price per hospital, with an optional branch price that wins |
| 3 | Should bill numbers restart each financial year (1 April), with no gaps? | Yes, one series per branch, with a separate one for pharmacy |
| 4 | May a due be allowed without approval? | No. Any unpaid amount for a self-paying patient needs approval |
| 5 | Can a cashier refund, or only pay out a refund someone approved? | Only pay out an approved refund |
| 6 | Are these new roles right: Cashier, Billing Head, Store Keeper? | Add them, with the permissions in the last section |

## 1. Prices

| Table | Holds | Rules the database enforces |
| --- | --- | --- |
| `payer` | Hospital, code, name, type (self-pay, insurance, company, scheme), price list, whether OP, IP and pharmacy are allowed, agreed discount %, payer's share %, active | Percentages from 0 to 100; code unique in a hospital |
| `price_list` | Hospital, code, name, whether it is the standard list | One standard list per hospital |
| `price` | Price list, service, optional branch, from and to dates, amount | Two periods cannot overlap for the same list, service and branch; amount not negative |
| `doctor_fee` | Doctor, branch, price list, kind (first visit, follow-up, emergency, in-patient visit), from and to dates, amount, doctor's share % | Periods cannot overlap |
| `billing_rule` | Branch, free follow-up days and visits, bed-day rule, from date | One rule in force per branch |
| `service` (exists) | Adds bill heading, tax %, whether price or quantity may be changed at the counter | |

**Finding a price:** the payer's list, else the hospital's standard list. In each, the branch price wins
over the hospital price. No price means the service cannot be billed, and the screen says so.

## 2. Billing

| Table | Holds | Rules the database enforces |
| --- | --- | --- |
| `patient_account` | Number, patient, visit, payer, coverage, credit limit, open or closed | One per visit |
| `charge` | Account, service or item, description, bill heading, quantity, unit price, discount, tax, total, patient's and payer's parts, department, doctor, doctor's share, time, **source type and ID**, the charge it reverses | Permanent. One charge per source. Reversed at most once. The parts add up to the total |
| `bill` | Number, series, account, totals, time | Permanent once issued |
| `bill_line` | Bill, charge | A charge is on one bill only |
| `credit_note` | Number, bill, amount, reason, approval | Permanent. All notes together cannot exceed the bill |
| `payment` | Number, account, kind (advance, settlement, refund), mode (cash, UPI, card, bank, cheque), amount, reference, cashier session, the payment it refunds, repeat-press key | Permanent. Amount above zero; the same key saves once |
| `payment_allocation` | Payment, bill, amount | Permanent. Cannot exceed the payment or the bill |
| `approval_request` | Kind (concession, due, refund, cancellation), account, bill, amount, reason, who asked, status, who decided | The person who asked cannot decide |
| `approval_limit` | Branch, role, kind, highest % and amount | |
| `cashier_session` | Cashier, branch, counter, opening cash, expected and counted cash, closing time, handed to | One open session per cashier and branch |
| `cash_entry` | Session, in or out, category, person, amount, reason | Permanent. Covers the old "Other Transactions" |
| `number_series` | Branch, kind, financial year, next number | Numbers are taken inside the saving transaction, so a failed save leaves no gap |

A mistake is never edited. The charge is reversed, a credit note is issued if it was already billed, and
the right charge is added. The balance is always worked out from these rows.

## 3. Stock

| Table | Holds | Rules the database enforces |
| --- | --- | --- |
| `item_category` | Name, parent | |
| `item` | Code, name, generic name, category, unit, pack size, HSN, tax %, minimum quantity, manufacturer; flags: sold to patients, has expiry, antibiotic, high risk, needs approval, discount allowed | Code unique |
| `store` | Branch, department, name, kind (central, pharmacy, department) | |
| `item_batch` | Item, batch number, expiry, MRP, unit cost | Expiry required when the item has one |
| `stock_movement` | Store, batch, kind, quantity in or out, **source type and ID**, reason | Permanent. One movement per source line, store and batch |
| `stock_balance` | Store, batch, quantity | Never below zero. Changed only together with a movement |

Vendors, goods received, requisitions and sales are built by the pharmacy and stores team in wave 2, on
top of these tables.

## 4. Beds and admission

| Table | Holds | Rules the database enforces |
| --- | --- | --- |
| `bed_type` | Hospital, name, and the services charged each day (bed, duty doctor, nursing) | |
| `bed` | Branch, ward or room (existing `location`), code, type, state (ready, cleaning, out of use) | Code unique in a branch |
| `admission` | Number, visit, patient, account, main and second doctor, admitted and discharged times, state | One per visit; one open admission per patient |
| `bed_stay` | Admission, bed, from, to | **Two stays cannot overlap in one bed**, nor for one admission |

"Occupied" is not stored. A bed is occupied when it has a stay with no end, so the two cannot disagree.

## 5. Live updates, background work and printing

| Table | Change |
| --- | --- |
| `outbox_event` (exists) | Adds next-try time and a claim, so a worker can retry safely. After each save the database signals open screens with record IDs only |
| `print_template` | Hospital, document kind, version, layout, active. A version in use is not edited |
| `printed_document` | Document kind, record, template version, copy number, who, when. The second copy prints "Duplicate" |

## 6. Permissions to add

New resources: `price`, `payment`, `approval`, `stock`, `admission`. R read, C create, U update, A approve.

| Role | price | billing | payment | approval | stock | admission |
| --- | --- | --- | --- | --- | --- | --- |
| Hospital Admin | RCU | R | R | RCA | R | R |
| Billing Head (new) | RCU | RCUA | RCUA | RCA | – | R |
| Billing Executive | R | RCU | RC | RC | – | R |
| Cashier (new) | R | RC | RC | RC | – | R |
| Receptionist | R | RC | RC | RC | – | RC |
| Pharmacist | R | RC | RC | RC | RCU | R |
| Store Keeper (new) | – | – | – | – | RCU | – |
| Doctor | R | – | – | – | – | RCU |
| Nurse | – | – | – | – | R | RU |

Super Admin had no access to patients or their bills until 2026-12-28, when the owner gave the role everything. An approval counts only within that role's
`approval_limit`.

## 7. Tests that must pass before wave 2

- The same order charged twice, at the same moment, gives one charge.
- Two sales of the last strip: one succeeds, one is refused.
- Two admissions to one bed: one succeeds, one is refused.
- A price change does not alter an earlier charge.
- Charges, credit notes, payments and refunds always give the same balance, over many random sequences.
- A cashier's expected cash equals their cash payments, refunds and entries.
- Nobody approves their own request, or one above their limit.
- A second screen shows the change within 2 seconds.
