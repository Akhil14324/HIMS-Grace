import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { rupees } from "@/modules/billing/money";
import { dayText } from "@/modules/consultation/policy";
import { PAY_MODES, VOUCHER_LABEL } from "@/modules/finance/policy";
import { getPayment } from "@/modules/finance/service";
import { requireUser } from "@/modules/identity/service";
import { Paper } from "@/modules/printing/components/paper";
import { countCopy, letterheadOf } from "@/modules/printing/service";
import { orRefused } from "@/modules/results/refused";

export const metadata: Metadata = { title: "Payment voucher" };

export default async function PaymentVoucher({ params }: PageProps<"/print/supplier-payments/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const p = permits(actor, "finance", "read") ? await orRefused(getPayment(actor, (await params).id)) : null;
  if (!p) return <main className="p-6"><AccessDenied title="Payment voucher" needs="This voucher does not exist, or your role does not open it." /></main>;
  const facts: [string, string][] = [["Voucher", p.number], ["Date", dayText(p.paidOn.toISOString().slice(0, 10))], ["Paid to", p.payeeName], ["Amount", rupees(p.amount)], ["Paid by", `${PAY_MODES[p.mode as keyof typeof PAY_MODES] ?? p.mode}${p.reference ? `, ${p.reference}` : ""}`], ["For", p.settles.join(", ")], ["Entered by", p.enteredBy], ["Approved by", p.status === "APPROVED" ? p.decidedBy ?? "" : "—"]];
  return (
    <Paper letterhead={await letterheadOf(p.branchId, "payment-voucher")} title="Payment voucher" mark={p.status === "APPROVED" ? undefined : VOUCHER_LABEL[p.status]} copy={p.status === "APPROVED" ? await countCopy(actor, "payment-voucher", p.id, p) : 1} back={{ href: "/billing/supplier-payments", label: "Back to payments" }}>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2">{facts.map(([l, v]) => <div key={l}><dt className="text-xs">{l}</dt><dd className="font-medium">{v}</dd></div>)}</dl>
      {p.note && <p>{p.note}</p>}
      <div className="flex justify-between gap-10 pt-12"><p className="border-t border-black pt-1">Received by, name and signature</p><p className="border-t border-black pt-1">Authorised signature</p></div>
    </Paper>
  );
}
