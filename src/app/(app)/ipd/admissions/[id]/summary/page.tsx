import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { PageHeader } from "@/components/shared/page-header";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied as Refused, permits } from "@/modules/access/service";
import { SummaryForm } from "@/modules/discharge/components/summary-form";
import { summaryForm } from "@/modules/discharge/service";
import { requireUser } from "@/modules/identity/service";
import { patientLabels } from "@/modules/patients/service";

export const metadata: Metadata = { title: "Discharge summary" };

export default async function SummaryPage({ params }: PageProps<"/ipd/admissions/[id]/summary">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  const needs = "The summary is written by a doctor who looks after this patient.";
  if (!permits(actor, "encounter", "approve")) return <AccessDenied title="Discharge summary" needs={needs} />;
  const view = await summaryForm(actor, id).catch((error) => { if (error instanceof Invalid || error instanceof Refused) return null; throw error; });
  if (!view) return <AccessDenied title="Discharge summary" needs={needs} />;
  const patient = (await patientLabels(actor, [view.admission.patientId])).get(view.admission.patientId);
  return (
    <>
      <PageHeader title="Discharge summary" description={`${patient ? `${patient.name} · ${patient.uhid} · ` : ""}${view.admission.number}. Filled in from the records; check and change what is needed.`}>
        <Link className="text-sm underline" href={`/ipd/admissions/${id}?tab=discharge`}>Back to the patient</Link>
      </PageHeader>
      <SummaryForm key={`${view.version}:${view.signedAt?.getTime() ?? 0}`} admissionId={id} initial={view.content} reports={view.reports} choices={view.choices} version={view.version} correcting={view.correcting} gone={view.admission.status !== "ADMITTED"} reason={view.reason} />
    </>
  );
}
