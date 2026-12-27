import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied as Refused, permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { BILLING_ROLES } from "@/modules/billing/components/nav";
import { rupees, type Amount } from "@/modules/billing/money";
import { HEADING_LABEL, KIND_LABEL, MODE_LABEL, PAYMENT_LABEL } from "@/modules/billing/policy";
import { opCard, printedBill, printedCredit, printedEstimate, printedPayment } from "@/modules/billing/views";
import { requireUser } from "@/modules/identity/service";
import { ageOn } from "@/modules/patients/policy";
import { Paper } from "@/modules/printing/components/paper";
import { countCopy, letterheadOf, type PrintKind } from "@/modules/printing/service";
import { token } from "@/modules/queue/policy";

/** The title becomes the PDF's file name, so it carries no patient name. */
export const metadata: Metadata = { title: "Billing print" };

const PAGES = ["bill", "detailed-bill", "receipt", "credit-note", "estimate", "op-card"] as const;
type Page = (typeof PAGES)[number];

export default async function BillingPrintPage({ params, searchParams }: PageProps<"/print/billing/[kind]/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { kind, id } = await params;
  if (!(PAGES as readonly string[]).includes(kind)) notFound();
  const denied = (needs: string) => <main className="p-6"><AccessDenied title="Billing print" needs={needs} /></main>;
  if (!permits(actor, "billing", "read")) return denied(BILLING_ROLES);
  try {
    return (await content(kind as Page, id, (await searchParams).card === "1", actor)) ?? denied("This document does not exist, or your role does not open it.");
  } catch (error) {
    if (error instanceof Refused) return denied("This document does not exist, or your role does not open it.");
    if (!(error instanceof Invalid)) throw error;
    return <main className="p-6 text-sm"><p>{error.message}</p><Link className="underline" href="/billing">Back to billing</Link></main>;
  }
}

async function content(kind: Page, id: string, withCard: boolean, actor: Awaited<ReturnType<typeof requireActor>>) {
  /** Counted only now that the reader may see it. */
  const paper = async (of: PrintKind, entityId: string, place: { branchId: string; patientId: string | null }) =>
    ({ letterhead: await letterheadOf(place.branchId, of), copy: await countCopy(actor, of, entityId, place) });

  if (kind === "bill" || kind === "detailed-bill") {
    const bill = await printedBill(actor, id);
    if (!bill) return null;
    const zone = bill.branch.timezone;
    const card = withCard && bill.account.visitId ? await opCard(actor, bill.account.visitId) : null;
    const sheet = await paper(kind, id, { branchId: bill.branchId, patientId: bill.account.patientId });
    if (card) await countCopy(actor, "op-card", card.encounterId, { branchId: card.branchId, patientId: card.patientId });
    const owed = bill.balance.patientOwes.minus(bill.balance.unbilledPatient);
    const full = kind === "detailed-bill";
    // A short bill lists what was done; a long one its headings, with the lines on the detailed bill.
    const lines = full || bill.lines.length <= 12;
    return (
      <Paper {...sheet} title={full ? "Detailed bill" : bill.paymentAllocations.length ? "Bill and receipt" : "Bill"} back={{ href: withCard ? "/billing/counter" : `/billing/accounts/${bill.accountId}`, label: withCard ? "Next patient" : "Back to the account" }}>
        <Facts rows={[["Bill", bill.number], ["Date", dateTimeIn(bill.createdAt, zone)], ...whose(bill.about), ["Account", bill.account.number]]} />
        <table className="w-full border-collapse" aria-label="Bill lines">
          <thead><Row head cells={lines ? ["Particulars", "Quantity", "Price", "Discount", "Amount"] : ["Heading", "Lines", "", "", "Amount"]} /></thead>
          {bill.groups.map((g) => (
            <tbody key={g.heading}>
              {lines ? (
                <>
                  <Row strong cells={[HEADING_LABEL[g.heading], "", "", "", full ? plain(g.total) : ""]} />
                  {bill.lines.filter((l) => l.heading === g.heading).map((l) => (
                    <Row key={l.id} cells={[`${l.description}${l.reversesId ? " (cancelled)" : ""}${l.coveredAmount.isZero() ? "" : " (in package)"}`, l.quantity.toString(), plain(l.unitPrice), l.discountAmount.isZero() ? "" : plain(l.discountAmount), plain(l.total)]} />
                  ))}
                </>
              ) : <Row cells={[HEADING_LABEL[g.heading], String(g.count), "", "", plain(g.total)]} />}
            </tbody>
          ))}
        </table>
        <Sums rows={[
          ["Total", bill.total], ...(bill.payerAmount.gt(0) ? [[`Payable by ${bill.about.payer ?? "payer"}`, bill.payerAmount], ["Payable by patient", bill.patientAmount]] as [string, Amount][] : []),
          ...bill.paymentAllocations.map((a): [string, Amount] => [`Paid, ${MODE_LABEL[a.payment.mode]}, receipt ${a.payment.number}`, a.amount]),
          ...bill.creditNotes.map((n): [string, Amount] => [`Credit note ${n.number}`, n.amount.negated()]),
        ]} />
        {owed.gt(0) && <p className="font-semibold">Still owed by the patient on issued bills: {rupees(owed)}</p>}
        {!!bill.taxes.length && (
          <table className="w-full max-w-sm border-collapse" aria-label="Tax by rate">
            <thead><Row head cells={["Tax rate", "Taxable", "Tax"]} /></thead>
            <tbody>{bill.taxes.map((t) => <Row key={t.percent} cells={[`${t.percent}%`, plain(t.taxable), plain(t.tax)]} />)}</tbody>
          </table>
        )}
        <Signature by={bill.by} />
        {card && <div className="break-before-page border-t border-black pt-4 print:border-0"><Card card={card} zone={zone} /></div>}
      </Paper>
    );
  }
  if (kind === "op-card") {
    const card = await opCard(actor, id);
    if (!card) return null;
    return (
      <Paper {...await paper("op-card", card.encounterId, card)} title="OP card" back={{ href: "/billing/counter", label: "Next patient" }}><Card card={card} zone={card.department.branch.timezone} /></Paper>
    );
  }
  if (kind === "receipt") {
    const payment = await printedPayment(actor, id);
    if (!payment) return null;
    const refund = payment.kind === "REFUND";
    return (
      <Paper {...await paper("receipt", id, { branchId: payment.branchId, patientId: payment.account.patientId })} title={refund ? "Refund voucher" : `${PAYMENT_LABEL[payment.kind]} receipt`} back={{ href: `/billing/accounts/${payment.accountId}`, label: "Back to the account" }}>
        <Facts rows={[[refund ? "Voucher" : "Receipt", payment.number], ["Date", dateTimeIn(payment.createdAt, payment.branch.timezone)], ...whose(payment.about), ["Account", payment.account.number], [refund ? "Paid back by" : "Paid by", `${MODE_LABEL[payment.mode]}${payment.reference ? ` · ${payment.reference}` : ""}`], ...(payment.payer ? [["Received from", payment.payer.name] as [string, string]] : [])]} />
        <p className="text-lg font-semibold">{refund ? "Amount paid back" : "Amount received"}: {rupees(payment.amount)}</p>
        {!!payment.paymentAllocations.length && <p>Set against {payment.paymentAllocations.map((a) => `${a.bill.number} (${rupees(a.amount)})`).join(", ")}</p>}
        <Signature by={payment.by} />
      </Paper>
    );
  }
  if (kind === "credit-note") {
    const note = await printedCredit(actor, id);
    if (!note) return null;
    return (
      <Paper {...await paper("credit-note", id, { branchId: note.bill.branchId, patientId: note.bill.account.patientId })} title="Credit note" back={{ href: `/billing/accounts/${note.bill.accountId}`, label: "Back to the account" }}>
        <Facts rows={[["Credit note", note.number], ["Date", dateTimeIn(note.createdAt, note.bill.branch.timezone)], ...whose(note.about), ["Against bill", note.bill.number], ["Reason", note.reason], ...(note.approval ? [["Approved by", `${note.approval.decidedBy?.name ?? "—"} (${note.approval.number})`] as [string, string]] : [])]} />
        <table className="w-full border-collapse" aria-label="Credited lines">
          <thead><Row head cells={["Particulars", "Quantity", "Amount"]} /></thead>
          <tbody>{note.creditNoteLines.map(({ charge }) => <Row key={charge.id} cells={[charge.description, charge.quantity.abs().toString(), plain(charge.total)]} />)}</tbody>
        </table>
        <Sums rows={[["Credited", note.amount]]} />
        <p>This lowers the bill. Money is returned only on a refund voucher.</p>
      </Paper>
    );
  }
  const estimate = await printedEstimate(actor, id);
  if (!estimate) return null;
  return (
    <Paper {...await paper("estimate", id, estimate)} title="Estimate" back={{ href: "/billing", label: "Back to billing" }}>
      <Facts rows={[["Patient", estimate.name], ["Date", dateTimeIn(estimate.createdAt, estimate.branch.timezone)], ...(estimate.package ? [["Package", estimate.package.name] as [string, string]] : []), ...(estimate.details ? [["For", estimate.details] as [string, string]] : [])]} />
      {!!estimate.package?.packageItems.length && <p>Covers: {estimate.package.packageItems.map((i) => i.service?.name ?? i.item?.name ?? HEADING_LABEL[i.heading!]).join(", ")}</p>}
      <p className="text-lg font-semibold">Estimated amount: {rupees(estimate.amount)}</p>
      <p>This is an estimate, not a bill. The final amount depends on the treatment needed.</p>
    </Paper>
  );
}

const plain = (value: Amount) => rupees(value).replace("₹", "");

function whose(about: { name: string; payer: string | null; patient: { sex: string; dateOfBirth: Date | null } | null; visit: { visitNumber: string; department: { name: string } | null; provider: { name: string } | null } | null }): [string, string][] {
  return [
    ["Patient", about.name], ...(about.patient ? [["Age and sex", ageSex(about.patient)] as [string, string]] : []),
    ...(about.visit ? [["Visit", [about.visit.visitNumber, about.visit.department?.name, about.visit.provider?.name].filter(Boolean).join(" · ")] as [string, string]] : []),
    ...(about.payer ? [["Payer", about.payer] as [string, string]] : []),
  ];
}
const ageSex = (p: { sex: string; dateOfBirth: Date | null }) => `${p.dateOfBirth ? `${ageOn(p.dateOfBirth, new Date())} years` : "Age not known"} · ${p.sex.toLowerCase()}`;

const Facts = ({ rows }: { rows: [string, string][] }) => (
  <dl className="grid grid-cols-1 gap-x-8 gap-y-1 sm:grid-cols-2 print:grid-cols-2">{rows.map(([label, value]) => <div key={label} className="flex gap-2"><dt className="w-24 shrink-0">{label}</dt><dd className="min-w-0 font-medium">{value}</dd></div>)}</dl>
);

function Row({ cells, head, strong }: { cells: string[]; head?: boolean; strong?: boolean }) {
  const Cell = head ? "th" : "td";
  return <tr className={head ? "border-y border-black" : strong ? "font-semibold" : "border-b border-black/20"}>{cells.map((c, i) => <Cell key={i} className={`py-1 pr-2 ${i ? "text-right tabular-nums" : "text-left"}`}>{c}</Cell>)}</tr>;
}

const Sums = ({ rows }: { rows: [string, Amount][] }) => (
  <dl className="ml-auto w-full max-w-md">{rows.map(([label, value], i) => <div key={label} className={`flex justify-between gap-4 py-0.5 ${i ? "" : "text-base font-semibold"}`}><dt>{label}</dt><dd className="tabular-nums">{rupees(value)}</dd></div>)}</dl>
);

const Signature = ({ by }: { by: string }) => <p className="pt-8 text-right">Prepared by {by}</p>;

function Card({ card, zone }: { card: NonNullable<Awaited<ReturnType<typeof opCard>>>; zone: string }) {
  const doctor = card.provider;
  return (
    <section aria-label="OP card" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-semibold uppercase">OP card</h2>
          <p>{doctor?.name ?? "Any doctor"}{doctor?.doctorProfile?.qualification ? `, ${doctor.doctorProfile.qualification}` : ""}</p>
          <p>{card.department.name}{doctor?.doctorProfile?.registrationNumber ? ` · Reg. ${doctor.doctorProfile.registrationNumber}` : ""}</p>
        </div>
        <p className="border border-black px-4 py-2 text-center"><span className="block text-xs">Token</span><span className="font-mono text-2xl font-bold">{token(card)}</span></p>
      </div>
      <Facts rows={[["Patient", card.name], ...(card.patient ? [["Age and sex", ageSex(card.patient)] as [string, string]] : []), ["Visit", card.visit.visitNumber], ["Arrived", dateTimeIn(card.createdAt, zone)], ...(card.encounter?.consultationKind ? [["Kind", KIND_LABEL[card.encounter.consultationKind]] as [string, string]] : [])]} />
      <p className="border-y border-black py-2">BP ________ &nbsp; Pulse ________ &nbsp; Temp ________ &nbsp; SpO2 ________ &nbsp; Weight ________</p>
      <div className="min-h-64"><p className="font-semibold">Notes</p></div>
    </section>
  );
}
