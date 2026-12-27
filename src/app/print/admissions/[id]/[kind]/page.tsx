import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { requireUser } from "@/modules/identity/service";
import { KIND_LABEL } from "@/modules/inpatient/policy";
import { getAdmission, getMedicoLegalCase, latestEstimate } from "@/modules/inpatient/service";
import { ageOn } from "@/modules/patients/policy";
import { getPatient } from "@/modules/patients/service";
import { Paper } from "@/modules/printing/components/paper";
import { countCopy, letterheadOf } from "@/modules/printing/service";

/** The title becomes the PDF's file name, so it carries no patient name. */
export const metadata: Metadata = { title: "Admission print" };

type Rows = [string, string | null | undefined][];
const Facts = ({ rows }: { rows: Rows }) => <dl className="grid grid-cols-2 gap-x-6 gap-y-2">{rows.map(([label, value]) => <div key={label}><dt className="text-xs">{label}</dt><dd className="whitespace-pre-wrap font-medium">{value || "—"}</dd></div>)}</dl>;
const Signatures = ({ names }: { names: string[] }) => <div className="grid grid-cols-2 gap-10 pt-14">{names.map((n) => <p key={n} className="border-t border-black pt-1">{n}</p>)}</div>;
const denied = (needs: string) => <main className="p-6"><AccessDenied title="Admission print" needs={needs} /></main>;

/** `id` is the admission, or the visit for a medico-legal case. */
export default async function AdmissionPrint({ params }: PageProps<"/print/admissions/[id]/[kind]">) {
  await requireUser();
  const actor = await requireActor();
  const { id, kind } = await params;
  const missing = "This paper does not exist, or your role does not open it.";

  if (kind === "medico-legal") {
    if (!permits(actor, "encounter", "read")) return denied("Medico-legal forms are open to clinical roles.");
    const visit = await getMedicoLegalCase(actor, id);
    const patient = visit && await getPatient(actor, visit.patientId);
    const form = visit?.medicoLegalCase;
    if (!visit || !patient || !form) return denied(missing);
    const copy = await countCopy(actor, "medico-legal", form.id, visit);
    return (
      <Paper letterhead={await letterheadOf(visit.branchId, "medico-legal")} title="Medico-legal case" copy={copy} back={{ href: `/emergency/cases/${id}`, label: "Back to the form" }}>
        <Facts rows={[["Case number", form.number], ["Visit", visit.visitNumber], ...person(patient), ["Arrived", dateTimeIn(visit.startedAt, visit.branch.timezone)], ["Brought by", form.broughtBy], ["Police station", form.policeStation], ["Police number", form.policeNumber], ["Police informed", form.informedAt && dateTimeIn(form.informedAt, visit.branch.timezone)]]} />
        <section><h2 className="font-semibold">Injuries and what is said to have happened</h2><p className="whitespace-pre-wrap">{form.injuries}</p></section>
        <p>Written by {visit.writtenBy} on {dateTimeIn(form.createdAt, visit.branch.timezone)}{visit.changedBy ? `. Corrected by ${visit.changedBy} on ${dateTimeIn(form.updatedAt, visit.branch.timezone)}` : ""}.</p>
        <Signatures names={["Doctor's name, signature and time", "Received by (police)"]} />
      </Paper>
    );
  }

  if (kind !== "form" && kind !== "estimate") notFound();
  if (!permits(actor, "admission", "read")) return denied("Admission papers need a role that opens admissions.");
  // An estimate is money: the desk and billing roles print it.
  if (kind === "estimate" && !permits(actor, "billing", "read")) return denied("Estimates are printed by the desk and billing roles.");
  const a = await getAdmission(actor, id);
  const patient = a && await getPatient(actor, a.patientId);
  if (!a || !patient) return denied(missing);
  const zone = a.branch.timezone;
  const back = { href: `/ipd/admissions/${id}`, label: "Back to the admission" };
  if (kind === "estimate") {
    const estimate = await latestEstimate(actor, id);
    if (!estimate) return denied("No estimate was given for this admission.");
    const copy = await countCopy(actor, "estimate", estimate.id, a);
    return (
      <Paper letterhead={await letterheadOf(a.branchId, "estimate")} title="Estimate of cost" copy={copy} back={back}>
        <Facts rows={[["Admission", a.number], ...person(patient), ["Provisional diagnosis", a.diagnosis], ["Doctor", a.mainDoctor.name], ["Payer", a.payer?.name ?? "The patient"], ["Given on", dateTimeIn(estimate.createdAt, zone)]]} />
        <p className="text-base">Estimated cost: <strong>{rupees(estimate.amount)}</strong></p>
        {estimate.details && <p className="whitespace-pre-wrap">Covers: {estimate.details}</p>}
        <p>This is an estimate. The final bill depends on the treatment given and may be more or less. A new estimate is given when the plan of treatment changes.</p>
        <Signatures names={["For the hospital", "Patient or attendant"]} />
      </Paper>
    );
  }
  const first = a.bedStays.at(-1);
  const copy = await countCopy(actor, "admission-form", a.id, a);
  return (
    <Paper letterhead={await letterheadOf(a.branchId, "admission-form")} title="Admission form" copy={copy} back={back}>
      <Facts rows={[
        ["Admission", a.number], ...person(patient), ["Mobile", patient.mobile], ["Address", [patient.addressLine, patient.city, patient.state, patient.postalCode].filter(Boolean).join(", ")],
        ["Admitted", dateTimeIn(a.admittedAt, zone)], ["Kind", KIND_LABEL[a.kind]], ["Department", a.department.name], ["Main doctor", a.mainDoctor.name], ["Second doctor", a.secondDoctor?.name], ["Provisional diagnosis", a.diagnosis],
        ["Bed on admission", first && `${first.bed.code}, ${first.bed.location.name} (${first.bed.bedType.name})`], ["Payer", [a.payer?.name ?? "The patient", a.payer?.policy].filter(Boolean).join(", policy ")],
        ["Attendant", [a.attendantName, a.attendantRelation, a.attendantPhone].filter(Boolean).join(" · ")], ["Expected discharge", a.expectedDischargeOn?.toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "UTC" })],
      ]} />
      <Signatures names={["Patient or attendant", "For the hospital"]} />
    </Paper>
  );
}

type Person = NonNullable<Awaited<ReturnType<typeof getPatient>>>;
const person = (p: Person): Rows => [
  ["Patient", `${p.givenName} ${p.familyName ?? ""}`.trim()], ["Patient ID", p.uhid], ["Age and sex", `${p.dateOfBirth ? `${ageOn(p.dateOfBirth, new Date())} years` : "age unknown"}, ${p.sex.toLowerCase()}`],
];
