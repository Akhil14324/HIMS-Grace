import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { CorrectForm } from "@/modules/consultation/components/correct-form";
import { SignedNote } from "@/modules/consultation/components/note-view";
import { readNote } from "@/modules/consultation/service";
import { requireUser } from "@/modules/identity/service";
import { PrescriptionLines } from "@/modules/prescribing/components/lines";

export const metadata: Metadata = { title: "Consultation note" };

/** One consultation for reading. Its author may open and correct it however long ago it was. */
export default async function NotePage({ params }: PageProps<"/clinical/notes/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  if (!permits(actor, "encounter", "read") || !permits(actor, "clinical-history", "read")) {
    return <AccessDenied title="Consultation note" needs="Notes are open to doctors and nurses who look after the patient." />;
  }
  const n = await readNote(actor, id);
  if (!n) return <AccessDenied title="Consultation note" needs="This note does not exist, or your role does not open it." />;
  return (
    <>
      <PageHeader title={n.patient.name} description={`${n.patient.age} · ${n.patient.sex} · ${n.patient.uhid} · ${n.department}, ${dateTimeIn(n.startedAt, n.zone)}${n.doctor ? ` · ${n.doctor}` : ""}`}>
        <div className="flex flex-wrap gap-4 text-sm">
          {n.signed.length > 0 && <Link className="underline" prefetch={false} href={`/print/encounters/${id}/prescription`}>Print prescription</Link>}
          <Link className="underline" href={`/patients/${n.patient.id}`}>Patient record</Link>
        </div>
      </PageHeader>
      <Card>
        <CardHeader><CardTitle>Note</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3">
          <SignedNote versions={n.signed} zone={n.zone} />
          {n.vitals && <p className="text-sm"><span className="font-medium">Vitals:</span> {n.vitals}</p>}
          {n.mayCorrect && n.status !== "IN_PROGRESS" && !n.draft && (
            <details className="text-sm">
              <summary className="cursor-pointer underline">Correct this note</summary>
              <CorrectForm key={n.signed[0].number} encounterId={id} initial={n.signed[0].note} version={n.signed[0].number} mode="correct" />
            </details>
          )}
          {n.draft && n.status !== "IN_PROGRESS" && <CorrectForm key={n.draft.version} encounterId={id} initial={n.draft.note} version={n.draft.version} mode="sign" />}
          {n.status === "IN_PROGRESS" && <p className="text-sm">The consultation is still open. <Link className="underline" href={`/opd/encounters/${id}`}>Go to it</Link></p>}
        </CardContent>
      </Card>
      {n.prescriptions.map((p) => (
        <Card key={p.id}>
          <CardHeader><CardTitle>Prescription {p.number}</CardTitle></CardHeader>
          <CardContent><PrescriptionLines lines={p.lines} path={`/clinical/notes/${id}`} /></CardContent>
        </Card>
      ))}
    </>
  );
}
