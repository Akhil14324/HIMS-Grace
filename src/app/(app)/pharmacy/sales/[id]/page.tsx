import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees, sum } from "@/modules/billing/money";
import { APPROVAL_LABEL, APPROVAL_STATUS, MODE_LABEL } from "@/modules/billing/policy";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/pharmacy/actions";
import { PharmacyNav } from "@/modules/pharmacy/components/parts";
import { getSale } from "@/modules/pharmacy/service";
import { one, Saved, Section } from "@/modules/stores/components/parts";
import { amount, expiryText, itemText } from "@/modules/stores/policy";

export const metadata: Metadata = { title: "Pharmacy sale" };

export default async function SaleDetailPage({ params, searchParams }: PageProps<"/pharmacy/sales/[id]">) {
  await requireUser();
  const actor = await requireActor(), { id } = await params;
  const sale = permits(actor, "dispensing", "read") ? await getSale(actor, id) : null;
  if (!sale) return <AccessDenied title="Pharmacy sale" needs="This sale does not exist, or your role does not open it." />;
  const dispenses = permits(actor, "dispensing", "update"), zone = sale.branch.timezone, counter = !!sale.bill && !sale.medicineRequest && !sale.isConsumption;
  const money = permits(actor, "billing", "read") || dispenses, held = sale.balance?.patientOwes.negated(), waiting = sum(sale.approvals.filter((a) => a.kind === "REFUND" && ["PENDING", "APPROVED"].includes(a.status)).map((a) => a.amount));
  const canReturn = dispenses && !sale.medicineRequest && !sale.isConsumption && sale.lines.some((l) => l.left.gt(0) && !l.never);
  return (
    <>
      <PageHeader title={`${sale.isConsumption ? "Used" : "Sale"} ${sale.number}`} description={[sale.who.name, sale.who.detail, dateTimeIn(sale.createdAt, zone)].filter(Boolean).join(" · ")}>
        <div className="flex flex-wrap gap-4 text-sm">
          {sale.bill && <Link prefetch={false} className="underline" href={`/print/pharmacy/bill/${id}`}>Print bill</Link>}
          {dispenses && !sale.isConsumption && <Link prefetch={false} className="underline" href={`/print/pharmacy/labels/${id}`}>Print labels</Link>}
          {money && <Link className="underline" href={`/billing/accounts/${sale.account.id}`}>Account</Link>}
        </div>
      </PageHeader>
      {dispenses && <PharmacyNav />}
      {one((await searchParams).saved) && <Saved>Given.{sale.bill ? " The bill is paid or on an approved due." : " It is on the running bill."} Print the labels{sale.bill ? " and the bill" : ""} above.</Saved>}
      <Section
        title={money ? `Total ${rupees(sale.total)}` : "Items"}
        note={<>Given by {sale.by ?? "—"} from {sale.store.name}.{sale.prescription && ` Prescription ${sale.prescription.number}, ${sale.prescription.doctor.name}.`}{sale.prescriberName && ` Prescribed by ${sale.prescriberName}, ${sale.prescriberAddress}.`}{sale.medicineRequest && ` For ward request ${sale.medicineRequest.number}.`}{sale.bill && ` Bill ${sale.bill.number}.`}{!sale.bill && " On the running bill."}</>}
      >
        <Table>
          <TableHeader><TableRow><TableHead>Item</TableHead><TableHead>Batch</TableHead><TableHead>Expiry</TableHead><TableHead className="text-right">Quantity</TableHead><TableHead className="text-right">Came back</TableHead>{money && <TableHead className="text-right">Amount</TableHead>}</TableRow></TableHeader>
          <TableBody>{sale.lines.map((l) => (
            <TableRow key={l.id}>
              <TableCell className="whitespace-normal">{itemText(l.item)}{l.substituteReason && <span className="block text-xs text-muted-foreground">Instead of {l.prescriptionLine?.medicineName ?? "what was asked"}: {l.substituteReason}</span>}{l.checkedBy && <span className="block text-xs text-muted-foreground">Checked by {l.checkedBy}</span>}</TableCell>
              <TableCell>{l.batch.batchNumber}</TableCell><TableCell>{expiryText(l.batch.expiry)}</TableCell><TableCell className="text-right">{amount(l.quantity)} {l.item.unit}</TableCell><TableCell className="text-right">{amount(l.quantity.minus(l.left))}</TableCell>{money && <TableCell className="text-right">{l.charge ? rupees(l.charge.total) : "Not charged"}</TableCell>}
            </TableRow>
          ))}</TableBody>
        </Table>
        {money && sale.bill && sale.bill.paymentAllocations.length > 0 && <p>Paid: {sale.bill.paymentAllocations.map((a) => `${rupees(a.amount)} by ${MODE_LABEL[a.payment.mode]} (${a.payment.number})`).join(", ")}</p>}
      </Section>
      {canReturn && (
        <details className="rounded-xl border p-4 text-sm">
          <summary className="cursor-pointer font-medium">Take medicines back</summary>
          <p className="my-2 text-muted-foreground">Check the original bill. Sealed medicines go back on the shelf; opened ones to the store that is not for sale. The money is paid back after someone else approves.</p>
          <ActionForm key={sale.returns.length} action={actions.returnSale} hidden={{ id, requestKey: randomUUID() }} submit="Take back" className="flex flex-col items-start gap-3">
            {sale.lines.filter((l) => l.left.gt(0)).map((l) => (
              <div key={l.id} className="flex flex-wrap items-center gap-2"><span className="min-w-48">{itemText(l.item)}, {l.batch.batchNumber}</span>
                {l.never ? <span className="text-muted-foreground">{l.never}</span> : <><input type="hidden" name="saleLineId" value={l.id} /><Input name="quantity" aria-label={`How many ${itemText(l.item)} came back`} inputMode="decimal" placeholder={`up to ${amount(l.left)}`} className="w-28" /><select name="condition" aria-label={`Condition of ${itemText(l.item)}`} className="h-8 rounded-md border border-input bg-background px-1"><option value="sealed">Sealed</option><option value="opened">Opened or damaged</option></select></>}
              </div>
            ))}
            <TextField label="Reason" name="reason" required maxLength={300} className="w-64" />
          </ActionForm>
        </details>
      )}
      {sale.returns.length > 0 && <Section title="Returns"><ul className="divide-y">{sale.returns.map((r) => <li key={r.id} className="py-1.5">{r.number} · {dateTimeIn(r.createdAt, zone)} · {r.by}: {r.saleReturnLines.map((l) => `${itemText(l.saleLine.item)} ${amount(l.quantity)}${l.restocked ? "" : " (not for sale)"}`).join(", ")}. {r.reason}</li>)}</ul></Section>}
      {counter && dispenses && (
        <Section title="Discount and refund" note={sale.balance && (sale.balance.patientOwes.gt(0) ? `The account owes ${rupees(sale.balance.patientOwes)}.` : held!.gt(0) ? `The hospital holds ${rupees(held!)} of the patient's money.` : "The account is settled.")}>
          {sale.approvals.length > 0 && <ul className="divide-y">{sale.approvals.map((a) => (
            <li key={a.id} className="flex flex-wrap items-end gap-3 py-2"><span>{APPROVAL_LABEL[a.kind]} {rupees(a.amount)} · {a.number}</span><Badge variant={a.status === "PENDING" ? "default" : "secondary"}>{APPROVAL_STATUS[a.status]}</Badge><span className="text-muted-foreground">{a.reason}{a.decisionNote && ` · ${a.decisionNote}`}</span>
              {a.kind === "REFUND" && a.status === "APPROVED" && <ActionForm action={actions.payBack} hidden={{ id, approvalId: a.id, requestKey: randomUUID() }} submit="Pay back"><SelectField label="How" name="mode">{Object.entries(MODE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField><TextField label="Reference (not for cash)" name="reference" maxLength={100} className="w-40" /></ActionForm>}
            </li>
          ))}</ul>}
          {held && held.minus(waiting).gt(0) && <ActionForm key={`r${sale.approvals.length}`} action={actions.askRefund} hidden={{ id, requestKey: randomUUID() }} submit={`Ask to pay back ${rupees(held.minus(waiting))}`} variant="outline"><TextField label="Reason" name="reason" required maxLength={300} /></ActionForm>}
          {sale.discountable.gt(0) && <details><summary className="cursor-pointer">Ask for a discount</summary><div className="mt-2"><ActionForm key={`d${sale.approvals.length}`} action={actions.askDiscount} hidden={{ id, requestKey: randomUUID() }} submit="Send to the approver" variant="outline"><TextField label={`Amount, up to ${rupees(sale.discountable)}`} name="amount" inputMode="decimal" required className="w-36" /><TextField label="Reason" name="reason" required maxLength={300} /></ActionForm></div></details>}
        </Section>
      )}
    </>
  );
}
