import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { Paper } from "@/modules/printing/components/paper";
import { DOCTOR_DECLARATION, FORM_F_LABELS, PATIENT_DECLARATION } from "@/modules/radiology/policy";
import { printFormF } from "@/modules/radiology/service";
import { orRefused } from "@/modules/results/refused";

export const metadata: Metadata = { title: "Form F" };

const PRINTED: (keyof typeof FORM_F_LABELS)[] = ["patientName", "age", "livingSons", "livingDaughters", "relativeName", "address", "referredBy", "lastPeriod", "weeks", "procedure", "indication", "date", "resultTo"];

export default async function PrintFormFPage({ params }: PageProps<"/print/form-f/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const print = await orRefused(printFormF(actor, (await params).id));
  if (!print) return <main className="p-6"><AccessDenied title="Form F" needs="This form does not exist, is not signed yet, or is not for your department." /></main>;
  const { form } = print;
  const signature = "border-t border-black pt-1";
  return (
    <Paper letterhead={print.letterhead} title="Form F" copy={print.copy} back={{ href: "/radiology/form-f", label: "Form F register" }}>
      <p>Record of ultrasound in pregnancy, kept under the Pre-Conception and Pre-Natal Diagnostic Techniques Act. Number {form.number}. Patient ID {form.patient.uhid}.</p>
      <dl className="grid grid-cols-[14rem_1fr] gap-y-1">
        {PRINTED.filter((k) => form.content[k]).map((k) => <div key={k} className="contents"><dt className="font-medium">{FORM_F_LABELS[k]}</dt><dd>{String(form.content[k])}</dd></div>)}
      </dl>
      <section className="break-inside-avoid space-y-10 pt-2"><p><strong>Patient.</strong> {form.content.patientWords ?? PATIENT_DECLARATION}</p><p className={`w-72 ${signature}`}>Signature or thumb impression of {form.content.patientName}</p></section>
      <section className="break-inside-avoid space-y-10 pt-2">
        <p><strong>Doctor.</strong> {form.content.doctorWords ?? DOCTOR_DECLARATION}</p>
        <p className={`w-96 ${signature}`}>{form.signedBy?.name} · Registration number: {form.signedBy?.doctorProfile?.registrationNumber ?? "not recorded"}<br />Signed electronically, {dateTimeIn(form.signedAt!, form.branch.timezone)}</p>
      </section>
    </Paper>
  );
}
