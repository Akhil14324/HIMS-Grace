import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { MODE_LABEL } from "@/modules/billing/policy";
import { requireUser } from "@/modules/identity/service";
import { orWhy } from "@/modules/pharmacy/components/parts";
import { billForPrint } from "@/modules/pharmacy/service";
import { Paper } from "@/modules/printing/components/paper";
import { countCopy, letterheadOf } from "@/modules/printing/service";
import { amount, expiryText } from "@/modules/stores/policy";

export const metadata: Metadata = { title: "Pharmacy bill" };

export default async function PharmacyBillPage({ params }: PageProps<"/print/pharmacy/bill/[id]">) {
  await requireUser();
  const actor = await requireActor(), { id } = await params;
  // Doctors and nurses see what was given, not the money.
  const data = permits(actor, "dispensing", "read") && permits(actor, "billing", "read") ? await billForPrint(actor, id) : null;
  if (!data) return <main className="p-6"><AccessDenied title="Pharmacy bill" needs="This sale has no pharmacy bill, or your role does not open it." /></main>;
  const { bill, sale, charges, tax, paid, credited } = data, { patient } = bill.account, zone = bill.branch.timezone;
  const { value: copy, why } = await orWhy(countCopy(actor, "bill", bill.id, { patientId: bill.account.patientId, branchId: bill.branchId }));
  if (copy === null) return <main className="p-6 text-sm">{why}</main>;
  const discount = charges.reduce((t, c) => t.plus(c.discountAmount), bill.total.minus(bill.total)), left = bill.patientAmount.minus(paid).minus(credited);
  return (
    <Paper letterhead={await letterheadOf(bill.branchId, "bill")} title="Pharmacy bill" copy={copy} back={{ href: `/pharmacy/sales/${id}`, label: "Back to sale" }}>
      <div className="flex flex-wrap justify-between gap-4">
        <div><p className="font-semibold">{patient ? [patient.givenName, patient.familyName].filter(Boolean).join(" ") : bill.account.customerName}</p>{patient && <p>Patient ID {patient.uhid}</p>}<p>Prescribed by {sale.prescription?.doctor.name ?? sale.prescriberName ?? "no prescription"}</p></div>
        <div className="text-right"><p className="font-semibold">Bill {bill.number}</p><p>{dateTimeIn(bill.createdAt, zone)}</p>{sale.prescription && <p>Prescription {sale.prescription.number}</p>}</div>
      </div>
      <table className="w-full"><thead><tr className="border-b border-black text-left"><th className="py-1">Item</th><th>HSN</th><th>Batch</th><th>Expiry</th><th className="text-right">Qty</th><th className="text-right">MRP</th><th className="text-right">Tax</th><th className="text-right">Amount</th></tr></thead>
        <tbody>{charges.map((c) => <tr key={c.id} className="border-b"><td className="py-1">{c.description}</td><td>{c.item?.hsn}</td><td>{c.batch?.batchNumber}</td><td>{c.batch && expiryText(c.batch.expiry)}</td><td className="text-right">{amount(c.quantity)}</td><td className="text-right">{rupees(c.unitPrice)}</td><td className="text-right">{amount(c.taxPercent)}%</td><td className="text-right">{rupees(c.total)}</td></tr>)}</tbody></table>
      <div className="flex flex-wrap justify-between gap-6">
        <table className="self-start text-xs"><caption className="text-left font-semibold">Tax included in the prices</caption><thead><tr className="text-left"><th className="pr-4">Rate</th><th className="pr-4 text-right">Taxable</th><th className="pr-4 text-right">CGST</th><th className="text-right">SGST</th></tr></thead>
          <tbody>{tax.map((t) => <tr key={t.rate}><td className="pr-4">{amount(t.rate)}%</td><td className="pr-4 text-right">{rupees(t.taxable)}</td><td className="pr-4 text-right">{rupees(t.tax.minus(t.tax.div(2).toDecimalPlaces(2)))}</td><td className="text-right">{rupees(t.tax.div(2).toDecimalPlaces(2))}</td></tr>)}</tbody></table>
        <dl className="grid grid-cols-[auto_auto] gap-x-6 text-right">
          {discount.gt(0) && <><dt>Discount given</dt><dd>{rupees(discount)}</dd></>}<dt className="font-semibold">Total</dt><dd className="font-semibold">{rupees(bill.total)}</dd>{bill.payerAmount.gt(0) && <><dt>Payer&apos;s part</dt><dd>{rupees(bill.payerAmount)}</dd></>}
          {bill.paymentAllocations.map((a) => <div key={a.id} className="contents"><dt>{MODE_LABEL[a.payment.mode]} {a.payment.number}</dt><dd>{rupees(a.amount)}</dd></div>)}{bill.creditNotes.map((n) => <div key={n.number} className="contents"><dt>Credit note {n.number}</dt><dd>−{rupees(n.amount)}</dd></div>)}
          {left.gt(0) && <><dt className="font-semibold">Still to pay</dt><dd className="font-semibold">{rupees(left)}</dd></>}
        </dl>
      </div>
      <p className="text-xs">Medicines are taken back only with this bill, sealed and within the days allowed. Refrigerated medicines and injections are not taken back.</p>
    </Paper>
  );
}
