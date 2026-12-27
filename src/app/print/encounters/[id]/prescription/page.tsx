import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { AccessDenied as Refused, permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { dayText } from "@/modules/consultation/policy";
import { prescriptionPaper } from "@/modules/consultation/service";
import { Signature } from "@/modules/images/components/signature";
import { requireUser } from "@/modules/identity/service";
import { FOOD_LABEL } from "@/modules/prescribing/policy";
import { Paper } from "@/modules/printing/components/paper";
import { countCopy, letterheadOf } from "@/modules/printing/service";

/** The title becomes the PDF's file name, so it carries no patient name. */
export const metadata: Metadata = { title: "Prescription" };

export default async function PrescriptionPrint({ params }: PageProps<"/print/encounters/[id]/prescription">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  const denied = <main className="p-6"><AccessDenied title="Prescription" needs="There is no completed consultation here, or your role does not open it." /></main>;
  if (!permits(actor, "encounter", "read") && !permits(actor, "dispensing", "read") && !permits(actor, "visit", "create")) return denied;
  let paper: Awaited<ReturnType<typeof prescriptionPaper>>;
  try {
    paper = await prescriptionPaper(actor, id);
  } catch (error) {
    if (error instanceof Refused) return denied;
    throw error;
  }
  if (!paper) return denied;
  const { patient, note, doctor, prescriptions } = paper;
  // Counted for the prescription itself, so a corrected one starts as an original again.
  const [letterhead, copy] = await Promise.all([
    letterheadOf(paper.branchId, "prescription"), countCopy(actor, "prescription", prescriptions[0]?.id ?? id, { patientId: paper.patientId, branchId: paper.branchId }),
  ]);
  const lines = prescriptions.flatMap((p) => p.lines).filter((l) => !l.stoppedAt);
  const replaces = prescriptions.some((p) => p.replaces);
  return (
    <Paper letterhead={letterhead} title="Prescription" copy={paper.copyOnly ? Math.max(copy, 2) : copy} mark={replaces ? "Corrected" : undefined}
      back={permits(actor, "encounter", "read") ? { href: `/opd/encounters/${id}`, label: "Back to the consultation" } : { href: `/patients/${patient.id}`, label: "Back to the patient" }}>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1">
        <div><dt className="inline font-medium">Patient: </dt><dd className="inline">{patient.name}</dd></div>
        <div><dt className="inline font-medium">Patient ID: </dt><dd className="inline">{patient.uhid}</dd></div>
        <div><dt className="inline font-medium">Age and sex: </dt><dd className="inline">{patient.age}, {patient.sex}</dd></div>
        <div><dt className="inline font-medium">Date: </dt><dd className="inline">{dateTimeIn(paper.at, paper.zone)}</dd></div>
        <div><dt className="inline font-medium">Department: </dt><dd className="inline">{paper.department}</dd></div>
        <div><dt className="inline font-medium">Visit: </dt><dd className="inline">{paper.visitNumber}{prescriptions.length > 0 && ` · ${prescriptions.map((p) => p.number).join(", ")}`}</dd></div>
      </dl>
      {paper.vitals && <p><span className="font-medium">Vitals:</span> {paper.vitals}</p>}
      {!!note?.diagnoses.length && <p><span className="font-medium">Diagnosis:</span> {note.diagnoses.map((d) => `${d.description}${d.kind === "PROVISIONAL" ? " (provisional)" : ""}`).join("; ")}</p>}
      {lines.length ? (
        <table className="w-full border-collapse text-left">
          <caption className="pb-1 text-left text-lg font-semibold">℞</caption>
          <thead><tr className="border-y border-black"><th className="py-1 pr-2">#</th><th className="pr-2">Medicine</th><th className="pr-2">Dose and time</th><th className="pr-2">Days</th><th>Quantity</th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.id} className="break-inside-avoid border-b align-top">
                <td className="py-1 pr-2">{i + 1}</td>
                {/* The generic name always, as doctors are told to prescribe. */}
                <td className="pr-2"><span className="font-medium uppercase">{l.genericName ?? l.medicineName}</span>{l.genericName && <span className="block">{l.medicineName}</span>}</td>
                <td className="pr-2">{l.dose}, {l.timing}<span className="block">{[l.route, l.food && l.food !== FOOD_LABEL.ANY ? l.food : null, l.instructions].filter(Boolean).join(" · ")}</span></td>
                <td className="pr-2">{l.days ?? "—"}</td>
                <td>{l.quantity ? `${l.quantity} ${l.unit ?? ""}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p>No medicines prescribed.</p>}
      {note?.advice && <div><p className="font-medium">Advice</p><p className="whitespace-pre-wrap">{note.advice}</p></div>}
      {note?.followUpOn && <p><span className="font-medium">Come again on:</span> {dayText(note.followUpOn)}</p>}
      <div className="pt-12 text-right">
        <Signature id={doctor.signatureId} />
        <p className="font-medium">{doctor.name}</p>
        {doctor.qualification && <p>{doctor.qualification}</p>}
        <p>Registration number: {doctor.registrationNumber ?? "not entered"}</p>
      </div>
    </Paper>
  );
}
