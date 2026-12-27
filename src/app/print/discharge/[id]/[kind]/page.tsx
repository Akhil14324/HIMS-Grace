import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied as Refused, permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { MODE_LABEL, PAYMENT_LABEL } from "@/modules/billing/policy";
import { dayText } from "@/modules/consultation/policy";
import { DECISION_LABEL, OUTCOME_LABEL, SUMMARY_FIELDS } from "@/modules/discharge/policy";
import { dischargeView, finalBill, summaryForPrint } from "@/modules/discharge/service";
import { requireUser } from "@/modules/identity/service";
import { ageOn } from "@/modules/patients/policy";
import { getPatient } from "@/modules/patients/service";
import { readTiming } from "@/modules/prescribing/policy";
import { Paper } from "@/modules/printing/components/paper";
import { countCopy, letterheadOf } from "@/modules/printing/service";
import { timingText } from "@/modules/nursing/policy";

/** The title becomes the PDF's file name, so it carries no patient name. */
export const metadata: Metadata = { title: "Discharge print" };

type Person = { givenName: string; familyName: string | null; uhid: string; sex: string; dateOfBirth: Date | null; dobEstimated: boolean };
const person = (p: Person): [string, string][] => [
  ["Patient", [p.givenName, p.familyName].filter(Boolean).join(" ")], ["Patient ID", p.uhid],
  ["Age and sex", `${p.dateOfBirth ? `${ageOn(p.dateOfBirth, new Date())} years${p.dobEstimated ? " (estimated)" : ""}` : "Age unknown"}, ${p.sex.toLowerCase()}`],
];
const Facts = ({ rows }: { rows: [string, string][] }) => <dl className="grid grid-cols-2 gap-x-6 gap-y-1">{rows.map(([label, value]) => <div key={label}><dt className="text-xs">{label}</dt><dd className="font-medium">{value}</dd></div>)}</dl>;
const Part = ({ title, children }: { title: string; children: React.ReactNode }) => <section className="break-inside-avoid"><h2 className="font-semibold">{title}</h2><div className="whitespace-pre-wrap">{children}</div></section>;
const denied = (needs: string) => <main className="p-6"><AccessDenied title="Discharge print" needs={needs} /></main>;
const refusedAsNull = (error: unknown) => { if (error instanceof Invalid || error instanceof Refused) return null; throw error; };

/** `id` is the admission. Until signed or billed the paper is marked, and its copies are not counted. */
export default async function DischargePrint({ params }: PageProps<"/print/discharge/[id]/[kind]">) {
  await requireUser();
  const actor = await requireActor();
  const { id, kind } = await params;
  const back = { href: `/ipd/admissions/${id}?tab=discharge`, label: "Back to the patient" };
  const missing = "This paper does not exist, or your role does not open it.";

  if (kind === "summary") {
    if (!permits(actor, "clinical-history", "read")) return denied("Discharge summaries are open to clinical roles.");
    const s = await summaryForPrint(actor, id).catch(refusedAsNull);
    if (!s) return denied(missing);
    const { admission: a, content } = s;
    const zone = a.branch.timezone;
    const copy = s.provisional ? 1 : await countCopy(actor, "discharge-summary", s.recordId, a);
    const died = content.outcome === "DIED";
    const shown = (names: string[]) => SUMMARY_FIELDS.filter((f) => names.includes(f.name) && content.fields[f.name]).map((f) => <Part key={f.name} title={f.label}>{content.fields[f.name]}</Part>);
    const left = a.dischargedAt ? dateTimeIn(a.dischargedAt, zone) : "Not yet";
    return (
      <Paper letterhead={await letterheadOf(a.branchId, "discharge-summary")} title={died ? "Death summary" : "Discharge summary"} copy={copy} mark={s.provisional ? "Provisional" : s.corrected ? "Corrected" : undefined} back={back}>
        <Facts rows={[...person(s.patient), ["Admission", a.number], ["Doctor", s.doctor], ["Department", s.department], ["Admitted", dateTimeIn(a.admittedAt, zone)], ["Discharged", left], ...(content.outcome ? [["How the patient left", OUTCOME_LABEL[content.outcome as keyof typeof OUTCOME_LABEL]] as [string, string]] : [])]} />
        {shown(["diagnosis", "icdCode", "reason", "history", "findings"])}
        {!!content.results.length && <Part title="Results">{content.results.map((r) => <p key={r.id}><span className="font-medium">{r.title}</span>, {r.day}: {r.text}</p>)}</Part>}
        {!!content.awaited?.length && <Part title="Reports still to come">{content.awaited.join(", ")}. Ask the hospital for them.</Part>}
        {!!content.implants?.length && <Part title="Implants">{content.implants.join("\n")}</Part>}
        {shown(["procedures", "course", "treatment", "condition", "delivery"])}
        {died && <Part title="Cause of death">{content.causeOfDeath}{content.diedAt && `\nTime of death: ${content.diedAt.replace("T", " ")}`}</Part>}
        {!!content.earlier.length && !died && <Part title="Medicines taken before admission"><ul>{content.earlier.map((m, i) => <li key={i}>{m.name}: {m.decision ? DECISION_LABEL[m.decision].toLowerCase() : "not decided"}{m.note && `, ${m.note}`}</li>)}</ul></Part>}
        {!died && (
          <Part title="Medicines to take home">
            {content.takeHome.length ? (
              <ol className="list-decimal pl-5">{content.takeHome.map((l, i) => {
                const read = readTiming(l);
                return <li key={i}><span className="font-medium">{l.medicineName}</span>{l.genericName && ` (${l.genericName})`}: {"timing" in read ? homeText(read.timing) : l.dose} · {l.route}{l.food !== "ANY" && ` · ${l.food.toLowerCase()} food`}{l.instructions && ` · ${l.instructions}`}</li>;
              })}</ol>
            ) : content.noMedicines ? "None" : "Not written yet"}
          </Part>
        )}
        {!died && shown(["advice", "diet", "review"])}
        {!died && content.reviewOn && <Part title="Come again on">{dayText(content.reviewOn)}</Part>}
        {!died && shown(["urgentHelp"])}
        {s.corrected && <p>Corrected: {s.reason}</p>}
        <div className="flex justify-between gap-10 pt-10"><p className="border-t border-black pt-1">Received by, name and signature</p><p className="border-t border-black pt-1 text-right">{s.signedBy ? `Signed by ${s.signedBy}, ${dateTimeIn(s.signedAt!, zone)}` : "Not signed"}</p></div>
      </Paper>
    );
  }

  if (kind !== "bill") notFound();
  if (!permits(actor, "billing", "read")) return denied("Bills need a billing role.");
  const bill = await finalBill(actor, id).catch(refusedAsNull);
  const view = bill && await dischargeView(actor, id);
  const patient = view && await getPatient(actor, view.admission.patientId);
  if (!bill || !view || !patient) return denied(missing);
  const a = view.admission, zone = a.branch.timezone, { billed } = view.progress;
  const copy = billed && bill.final ? await countCopy(actor, "detailed-bill", bill.final.id, a) : 1;
  const owes = bill.balance.patientOwes;
  const right = "py-0.5 text-right";
  return (
    <Paper letterhead={await letterheadOf(a.branchId, "bill")} title="In-patient bill" copy={copy} mark={billed ? undefined : "Interim"} back={back}>
      <Facts rows={[...person(patient), ["Admission", a.number], ["Admitted", dateTimeIn(a.admittedAt, zone)], ["Discharged", a.dischargedAt ? dateTimeIn(a.dischargedAt, zone) : "Not yet"], ["Paid by", bill.payer ?? "The patient"], ["Bills", bill.bills.map((b) => b.number).join(", ") || "None yet"]]} />
      <table className="w-full"><thead><tr className="border-b border-black text-left"><th>Description</th><th className="text-right">Quantity</th><th className="text-right">Rate</th><th className="text-right">Amount</th></tr></thead>
        {bill.headings.filter((h) => h.lines.length).map((h) => (
          <tbody key={h.heading}>
            <tr className="border-t border-black font-semibold"><td colSpan={3} className="pt-1">{h.label}</td><td className="pt-1 text-right">{rupees(h.total)}</td></tr>
            {h.lines.map((l) => <tr key={l.id}><td className="py-0.5 pl-3">{l.description}{l.reversesId && " (taken back)"}{l.coveredAmount.gt(0) && " (in the package)"}</td><td className={right}>{l.kind === "CONCESSION" ? "" : String(l.quantity)}</td><td className={right}>{l.kind === "CONCESSION" ? "" : rupees(l.unitPrice)}</td><td className={right}>{rupees(l.total)}</td></tr>)}
          </tbody>
        ))}
      </table>
      <table className="ml-auto"><tbody>
        {([["Total", bill.totals.total], ["Covered by a package, not charged", bill.totals.covered], [`${bill.payer ?? "Payer"} pays`, bill.totals.payer], ["Patient pays", bill.totals.patient]] as const).filter(([l, v]) => v.gt(0) || l === "Total" || l === "Patient pays").map(([l, v]) => <tr key={l}><td className="pr-8">{l}</td><td className="text-right font-semibold">{rupees(v)}</td></tr>)}
        {bill.payments.filter((p) => !p.payerId).map((p) => <tr key={p.id}><td className="pr-8">{PAYMENT_LABEL[p.kind]} {p.number}, {MODE_LABEL[p.mode]}</td><td className="text-right">{rupees(p.kind === "REFUND" ? p.amount.negated() : p.amount)}</td></tr>)}
        <tr className="border-t border-black font-semibold"><td className="pr-8">{owes.lt(0) ? "To pay back to the patient" : "Still to be paid by the patient"}</td><td className="text-right">{rupees(owes.abs())}</td></tr>
      </tbody></table>
    </Paper>
  );
}

/** Home timings are words, because the ward's clock times mean nothing there. */
function homeText(t: Parameters<typeof timingText>[0]): string {
  if (t.whenNeeded || t.everyHours) return timingText(t);
  const times = (["morning", "afternoon", "evening", "night"] as const).filter((k) => t[k]).map((k) => `${t[k]} ${t.doseUnit} ${k === "night" ? "at night" : `in the ${k}`}`);
  return `${times.join(", ")}${t.days ? `, for ${t.days} ${t.days === 1 ? "day" : "days"}` : ""}`;
}
