import { randomUUID } from "node:crypto";
import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Choose, More, row, Section } from "@/components/shared/sections";
import { Badge } from "@/components/ui/badge";
import { requireActor } from "@/modules/access/current";
import { holdsAt } from "@/modules/access/input";
import { branchesWith, permits } from "@/modules/access/service";
import { localParts } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { dayText } from "@/modules/consultation/policy";
import * as actions from "@/modules/finance/actions";
import { FINANCE_ROLES, FinanceNav, PayFields } from "@/modules/finance/components/parts";
import { expenses } from "@/modules/finance/service";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";

export const metadata: Metadata = { title: "Expenses" };
const on = (d: Date) => dayText(d.toISOString().slice(0, 10));

export default async function ExpensesPage() {
  await requireUser();
  const actor = await requireActor();
  const branch = permits(actor, "finance", "read") ? await shownBranch(await branchesWith(actor, "finance", "read")) : null;
  if (!branch) return <AccessDenied title="Expenses" needs={FINANCE_ROLES} />;
  const { rows, categories, vendors } = await expenses(actor, branch.id), enter = holdsAt(actor, "finance", "create", branch), today = localParts(new Date(), branch.timezone).date;
  return (
    <>
      <PageHeader title="Expenses" description="Bills that are not goods for the stores: electricity, rent, repairs, salaries"><FinanceNav actor={actor} /></PageHeader>
      {enter && (
        <Section title="Enter a bill" note="Goods for the stores come in by themselves when they are received.">
          <ActionForm action={actions.addExpense} hidden={{ branchId: branch.id, requestKey: randomUUID() }} submit="Save bill" keep="until-saved" className={row}>
            <SelectField label="Kind" name="category" required defaultValue=""><option value="" disabled>Choose…</option>{categories.map((c) => <option key={c}>{c}</option>)}</SelectField>
            <SelectField label="Supplier on the list" name="vendorId" defaultValue=""><Choose first="Not on the list" rows={vendors} /></SelectField><TextField label="Or paid to" name="payeeName" maxLength={120} />
            <TextField label="What it is for" name="description" required maxLength={300} className="w-72 max-w-full" /><TextField label="Invoice number" name="invoiceNumber" maxLength={60} /><TextField label="Date of the bill" name="invoiceDate" type="date" max={today} required defaultValue={today} className="w-40" /><TextField label="Pay by" name="dueOn" type="date" className="w-40" />
            <TextField label="Amount with tax (₹)" name="amount" inputMode="decimal" required maxLength={14} className="w-40" /><TextField label="Tax in it (₹)" name="taxAmount" inputMode="decimal" maxLength={14} className="w-32" />
          </ActionForm>
        </Section>
      )}
      <Section title="Bills">
        <ul className="divide-y" aria-label="Expenses">
          {rows.map((e) => (
            <li key={e.id} className="flex flex-col gap-1 py-3">
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><Badge variant={e.state === "Paid" ? "secondary" : e.state === "Cancelled" ? "destructive" : "outline"}>{e.state}</Badge><span className="font-medium">{rupees(e.amount)}</span><span>{e.payeeName}</span><span className="text-muted-foreground">{e.number} · {e.category}{e.invoiceNumber && ` · invoice ${e.invoiceNumber}`} · {on(e.invoiceDate)}, due {on(e.dueOn)} · {e.by}</span></p>
              <p>{e.description}{e.cancelReason && ` · Cancelled: ${e.cancelReason}`}</p>
              {enter && !e.cancelledAt && e.left.gt(0) && <More label={`Pay ${e.number}`}><ActionForm keep key={String(e.left)} action={actions.enterPayment} hidden={{ branchId: branch.id, ...(e.vendorId ? { vendorId: e.vendorId } : { expenseId: e.id }), billId: e.id, billKind: "expense", requestKey: randomUUID() }} submit="Enter payment" className={row}><TextField label="Amount (₹)" name="billAmount" inputMode="decimal" required defaultValue={e.left.toFixed(2)} className="w-36" /><PayFields today={today} /></ActionForm></More>}
              {enter && !e.cancelledAt && e.left.eq(e.amount) && <More label="Entered by mistake"><ActionForm action={actions.cancelExpense} hidden={{ id: e.id, version: e.version }} submit="Cancel bill" variant="outline" className={row}><TextField label="Reason" name="reason" required maxLength={300} /></ActionForm></More>}
            </li>
          ))}
          {!rows.length && <li className="py-2 text-muted-foreground">None yet.</li>}
        </ul>
      </Section>
    </>
  );
}
