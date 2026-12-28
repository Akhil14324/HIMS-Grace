/** Parts shared by the screens about what the hospital owes. */
import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Labels, Links, More, row } from "@/components/shared/sections";
import { Badge } from "@/components/ui/badge";
import { permits, type Actor } from "@/modules/access/service";
import { rupees } from "@/modules/billing/money";
import { dayText } from "@/modules/consultation/policy";

import * as actions from "../actions";
import { PAY_MODES, VOUCHER_LABEL } from "../policy";
import type { supplierPayments } from "../service";

export const FINANCE_ROLES = "What the hospital owes is open to the Accountant, the Billing Head and the Hospital Admin.";
export const FinanceNav = ({ actor }: { actor: Actor }) => (
  <Links label="Accounts" links={[permits(actor, "billing", "read") && ["/billing", "Billing"], ["/billing/suppliers", "What we owe"], ["/billing/expenses", "Expenses"], ["/billing/supplier-payments", "Payments"], ["/reports/daybook", "Day book"]]} />
);

export const PayFields = ({ today }: { today: string }) => (
  <>
    <SelectField label="Paid by" name="mode" defaultValue="BANK"><Labels of={PAY_MODES} /></SelectField><TextField label="Reference or cheque number" name="reference" maxLength={100} /><TextField label="Paid on" name="paidOn" type="date" required defaultValue={today} className="w-40" /><TextField label="Note" name="note" maxLength={300} />
  </>
);

type Payment = Awaited<ReturnType<typeof supplierPayments>>[number];
export const PaymentList = ({ rows, empty }: { rows: Payment[]; empty: string }) => (
  <ul className="divide-y" aria-label="Payments">
    {rows.map((p) => (
      <li key={p.id} className="flex flex-col gap-2 py-3">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><Badge variant={p.status === "APPROVED" ? "secondary" : p.status === "REQUESTED" ? "default" : "destructive"}>{VOUCHER_LABEL[p.status]}</Badge><span className="font-medium">{rupees(p.amount)}</span><span>{p.payeeName}</span>
          <span className="text-muted-foreground">{p.number} · {PAY_MODES[p.mode as keyof typeof PAY_MODES] ?? p.mode}{p.reference && ` ${p.reference}`} · {dayText(p.paidOn.toISOString().slice(0, 10))} · for {p.settles.join(", ")}</span><Link className="underline" prefetch={false} href={`/print/supplier-payments/${p.id}`}>Print</Link></p>
        <p className="text-muted-foreground">Entered by {p.enteredBy}{p.decidedBy && `, ${p.status === "REFUSED" ? "refused" : "approved"} by ${p.decidedBy}`}{p.note && ` · ${p.note}`}{p.decisionNote && ` · ${p.decisionNote}`}</p>
        {p.mayDecide && <ActionForm keep key={p.version} action={actions.decidePayment} hidden={{ id: p.id, version: p.version }} submit="Save" className={row}><SelectField label="Decision" name="answer" required defaultValue=""><option value="" disabled>Choose…</option><option value="approve">Approve: it is paid</option><option value="refuse">Refuse</option></SelectField><TextField label="Note (needed when refused)" name="note" maxLength={300} /></ActionForm>}
        {p.mayCancel && <More label="Cancel this payment"><ActionForm action={actions.cancelPayment} hidden={{ id: p.id, version: p.version }} submit="Cancel payment" variant="outline" className={row}><TextField label="Reason" name="reason" required maxLength={300} placeholder="Cheque bounced" /></ActionForm></More>}
      </li>
    ))}
    {!rows.length && <li className="py-2 text-muted-foreground">{empty}</li>}
  </ul>
);
