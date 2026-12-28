import { randomUUID } from "node:crypto";
import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { PageHeader } from "@/components/shared/page-header";
import { row, Section } from "@/components/shared/sections";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { requireActor } from "@/modules/access/current";
import { holdsAt } from "@/modules/access/input";
import { branchesWith, permits } from "@/modules/access/service";
import { localParts } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { dayText } from "@/modules/consultation/policy";
import { enterPayment } from "@/modules/finance/actions";
import { FINANCE_ROLES, FinanceNav, PayFields, PaymentList } from "@/modules/finance/components/parts";
import { supplierAccount } from "@/modules/finance/service";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";

export const metadata: Metadata = { title: "Supplier" };

export default async function SupplierPage({ params }: PageProps<"/billing/suppliers/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const branch = permits(actor, "finance", "read") ? await shownBranch(await branchesWith(actor, "finance", "read")) : null;
  const found = branch ? await supplierAccount(actor, branch.id, (await params).id) : null;
  if (!branch || !found) return <AccessDenied title="Supplier" needs={FINANCE_ROLES} />;
  const { vendor, open, owed, payments } = found, pay = holdsAt(actor, "finance", "create", branch) && open.some((b) => b.kind !== "return");
  const list = (
    <table className="w-full text-left" aria-label="Open bills"><thead><tr className="border-b">{["Bill", "Date", "Due", "Amount", "Still open", ...(pay ? ["Pay now (₹)"] : [])].map((l, i) => <th key={l} scope="col" className={`py-1 font-medium ${i > 2 ? "text-right" : ""}`}>{l}</th>)}</tr></thead>
      <tbody>{open.map((b) => <tr key={b.id} className="border-b last:border-0"><td className="py-1.5"><span className="font-medium">{b.number}</span> <span className="text-muted-foreground">{b.reference}</span> {b.overdue && <Badge variant="destructive">Overdue</Badge>}</td><td>{dayText(b.day)}</td><td>{b.kind === "return" ? "—" : dayText(b.dueOn)}</td><td className="text-right">{rupees(b.total)}</td><td className="text-right font-medium">{rupees(b.left)}</td>
        {pay && <td className="py-1 text-right"><input type="hidden" name="billId" value={b.id} /><input type="hidden" name="billKind" value={b.kind} /><Input className="ml-auto w-32 text-right" name="billAmount" inputMode="decimal" maxLength={14} aria-label={`${b.kind === "return" ? "Take off for" : "Pay for"} ${b.number}`} placeholder={b.left.abs().toFixed(2)} autoComplete="off" /></td>}</tr>)}
        {!open.length && <tr><td colSpan={6} className="py-2 text-muted-foreground">Nothing is open.</td></tr>}</tbody></table>
  );
  return (
    <>
      <PageHeader title={vendor.name} description={[vendor.gstin && `GSTIN ${vendor.gstin}`, vendor.phone, vendor.paymentDays !== null && `pays within ${vendor.paymentDays} days`].filter(Boolean).join(" · ") || "Supplier"}><FinanceNav actor={actor} /></PageHeader>
      <Section title={`Owed: ${rupees(owed)}`} note={pay ? "Write how much of each bill is paid now. For goods sent back, write how much is taken off." : undefined}>
        {pay ? <ActionForm keep key={open.map((b) => b.id + b.left).join()} action={enterPayment} hidden={{ branchId: branch.id, vendorId: vendor.id, requestKey: randomUUID() }} submit="Enter payment" className="flex flex-col items-start gap-4">{list}<div className={row}><PayFields today={localParts(new Date(), branch.timezone).date} /></div></ActionForm> : list}
      </Section>
      <Section title="Payments"><PaymentList rows={payments} empty="None yet." /></Section>
    </>
  );
}
