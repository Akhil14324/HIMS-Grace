# Building a module on the core

Read [CLAUDE.md](../CLAUDE.md) first, then your part of [MODULE_DATA_SPEC.md](MODULE_DATA_SPEC.md). All tables
exist already; `prisma/schema/` has one file per area.

## What the core gives you

| Need | Use |
| --- | --- |
| Is this person allowed, at this branch? | `requireAtBranch(actor, resource, action, branchId, patientId?)`, `branchesWith(...)`, `authorize` + filters in `access/policy.ts`, `requirePermission` |
| A rule the hospital may change | `settingOf("billing.payBeforeTests", { branchId })`; add yours to `settings/catalogue.ts` |
| A price, a doctor's fee, first visit or follow-up | `pricesOf`, `feeOf`, `followUpOf` in `pricing/service.ts` |
| Charge for something | `openAccount`, `postCharge`, `reverseCharge`, `balanceOf`, `isSettled` in `billing/accounts.ts`. One source and line is charged once |
| Charge for an order | Automatic when it is raised (`billing/orders.ts`); `accountOfRequest` + `isSettled` tell whether it is paid |
| Move a department's task along | `advanceRequest` in `work/service.ts` |
| Bill, payment, refund, approval, cashier's counter | `billing/service.ts` |
| Money and quantities | `billing/money.ts`: `D`, `paise`, `sum`, `rupees`. Never plain numbers |
| Stock in or out | `moveStock`, `usableBatches`, `pickBatches`, `batchFor` in `stock/service.ts` |
| A note, assessment, report or summary | `records/service.ts`: `recordFor`/`newRecord`, `saveDraft`, `signDraft`, `currentOf` |
| A number such as `LAB-LVCC-26-27-000001` | `nextNumber(tx, branchId, "LAB")` |
| One at a time | `lock(tx, "key")` |
| Tell other screens | `announce(tx, topic, branchId, id)` in the transaction, and `<LiveRefresh topics branch />` on the page |
| Print | `countCopy`, `letterheadOf`, `<Paper>` in `modules/printing`; pages under `src/app/print/` |

## Rules

1. Services check permission first, then change data in one transaction with its audit entry. IDs only in the audit.
2. Every form that creates something carries a hidden `requestKey` (`randomUUID()` made by the page); pressing twice
   returns the first result.
3. No optimistic screens. Say "Saved" only after the commit.
4. After an action, refresh only what changed: `revalidatePath("/laboratory")`, never `revalidatePath("/", "layout")`.
5. Load little: today's work first, 20 to 50 rows, the rest on click or search. Ask for independent things with
   `Promise.all`, and never query inside a loop over rows. (Inside `$transaction`, one query after another.)
6. Never put a patient's name, a number or a search word in an address.
7. A module uses another only through its service, or the core. It never writes another module's tables.
8. Every page contains the line `await requireUser();`, and says who can open it when refusing.
9. Plain words on screens. Keep statuses as word plus badge, never colour alone. Every field has a label.
10. Tests in `tests/db/<module>.test.ts` with `tests/db/support.ts`: normal use, a refused person, a double press, two
    people at once. Fictional data only.
