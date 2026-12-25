import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { ENCOUNTER_LABEL } from "@/modules/care/policy";
import { getEncounter } from "@/modules/care/service";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/queue/actions";

export const metadata: Metadata = { title: "Encounter" };

export default async function EncounterPage({ params }: PageProps<"/opd/encounters/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  if (!permits(actor, "encounter", "read")) {
    return <AccessDenied title="Encounter" needs="Encounters are open to clinical roles such as Doctor and Nurse." />;
  }
  const encounter = await getEncounter(actor, id);
  if (!encounter) return <AccessDenied title="Encounter" needs="This encounter does not exist, or your role does not open it." />;

  const zone = encounter.department.branch.timezone;
  const here = { branchId: encounter.branchId, departmentId: encounter.departmentId };
  const mayDoctor = permits(actor, "encounter", "approve", here);
  // A colleague's encounter has to be taken over before it can be run.
  const theirs = !!encounter.providerId && encounter.providerId !== actor.userId;
  const mayRun = mayDoctor && !theirs;
  const mayCancel = permits(actor, "encounter", "update", here);
  const closed = encounter.status === "COMPLETED" || encounter.status === "CANCELLED";

  return (
    <>
      <PageHeader
        title={`Encounter ${encounter.encounterNumber}`}
        description={encounter.patient ? `${encounter.patient.name} · ${encounter.patient.uhid}` : "Patient not open to your role"}
      >
        <div className="flex flex-wrap gap-4 text-sm">
          {encounter.patient && <Link className="underline" href={`/patients/${encounter.patient.id}`}>Patient record</Link>}
          <Link className="underline" href={`/opd/visits/${encounter.visitId}`}>Visit {encounter.visit.visitNumber}</Link>
          <Link className="underline" href="/opd">OPD</Link>
        </div>
      </PageHeader>
      <Card>
        <CardHeader>
          <CardTitle>Encounter</CardTitle>
          <CardDescription><Badge variant="secondary">{ENCOUNTER_LABEL[encounter.status]}</Badge></CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
            <div>Department: {encounter.department.name}</div>
            <div>Doctor: {encounter.provider?.name ?? "Not assigned yet"}</div>
            <div>{encounter.status === "PLANNED" ? "Arrived" : "Started"}: {dateTimeIn(encounter.startedAt, zone)}</div>
            <div>Ended: {encounter.endedAt ? dateTimeIn(encounter.endedAt, zone) : "—"}</div>
          </dl>
          <p className="text-muted-foreground">Notes, diagnoses, prescriptions and orders are not built yet.</p>
          {closed && <p>This encounter is closed and cannot be changed.</p>}
          {encounter.status === "PLANNED" && mayRun && <ActionForm action={actions.startConsultation} hidden={{ id }} submit="Start consultation" />}
          {!closed && mayDoctor && theirs && (
            <ActionForm action={actions.takeOver} hidden={{ id }} submit="Take over encounter" variant="outline">
              <TextField label="Reason for taking over" name="reason" required maxLength={300} />
            </ActionForm>
          )}
          {encounter.status === "PLANNED" && mayCancel && (
            <ActionForm action={actions.cancelEncounter} hidden={{ id }} submit="Cancel encounter" variant="outline">
              <TextField label="Reason for cancelling" name="reason" required maxLength={300} />
            </ActionForm>
          )}
          {encounter.status === "IN_PROGRESS" && mayRun && (
            <ActionForm action={actions.completeConsultation} hidden={{ id }} submit="Complete consultation">
              <label className="flex items-center gap-1"><input type="checkbox" name="finishVisit" defaultChecked /> Also end the visit if nothing else is waiting</label>
            </ActionForm>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Status history</CardTitle></CardHeader>
        <CardContent>
          <ul className="divide-y text-sm" aria-label="Status history">
            {encounter.events.map((e) => <li key={e.id} className="py-1">{dateTimeIn(e.occurredAt, zone)} · {e.by} · {e.note && e.fromStatus === e.toStatus ? e.note : [ENCOUNTER_LABEL[e.toStatus], e.note].filter(Boolean).join(": ")}</li>)}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
