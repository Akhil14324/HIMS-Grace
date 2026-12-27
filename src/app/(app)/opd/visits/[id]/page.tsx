import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { grantsFor } from "@/modules/access/policy";
import { permits } from "@/modules/access/service";
import { bookingChoices } from "@/modules/appointments/availability";
import { dateTimeIn } from "@/modules/appointments/policy";
import { ENCOUNTER_LABEL, VISIT_STATUS_LABEL, VISIT_TYPE_LABEL } from "@/modules/care/policy";
import { reprintable } from "@/modules/consultation/service";
import { getVisit } from "@/modules/care/service";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/queue/actions";

export const metadata: Metadata = { title: "Visit" };

export default async function VisitPage({ params }: PageProps<"/opd/visits/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  if (!permits(actor, "visit", "read")) return <AccessDenied title="Visit" needs="Visits need a role with access to them." />;
  const visit = await getVisit(actor, id);
  if (!visit) return <AccessDenied title="Visit" needs="This visit does not exist, or your role does not open it." />;

  const zone = visit.branch.timezone;
  const own = new Set(grantsFor(actor.grants, "encounter", "create").map((g) => g.departmentId));
  const departments = own.size
    ? (await bookingChoices(actor)).departments.filter((d) => own.has(d.id) && d.branchId === visit.branchId)
    : [];
  const papers = !visit.encounters && permits(actor, "visit", "create", { branchId: visit.branchId }) ? await reprintable(actor, visit) : [];
  const open = visit.status === "OPEN";

  return (
    <>
      <PageHeader title={`Visit ${visit.visitNumber}`} description={visit.patient ? `${visit.patient.name} · ${visit.patient.uhid}` : "Patient not open to your role"}>
        {visit.patient && <Link className="text-sm underline" href={`/patients/${visit.patient.id}?tab=visits`}>All visits of this patient</Link>}
      </PageHeader>
      <Card>
        <CardHeader><CardTitle>Visit</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
            <div>Status: <Badge variant="secondary">{VISIT_STATUS_LABEL[visit.status]}</Badge></div>
            <div>Type: {VISIT_TYPE_LABEL[visit.type]}{visit.walkIn ? " · walk-in" : ""}</div>
            <div>Responsible department: {visit.department?.name ?? "—"}</div>
            <div>Assigned doctor: {visit.provider?.name ?? "—"}</div>
            <div>Started: {dateTimeIn(visit.startedAt, zone)}</div>
            <div>Ended: {visit.endedAt ? dateTimeIn(visit.endedAt, zone) : "—"}</div>
            {visit.closeReason && <div>Reason for closing late: {visit.closeReason}</div>}
            {visit.appointment && permits(actor, "appointment", "read") && (
              <div>Appointment: <Link className="underline" href={`/appointments/${visit.appointment.id}`}>{visit.appointment.number}</Link></div>
            )}
          </dl>
          {open && permits(actor, "visit", "update", { branchId: visit.branchId }) && (
            <ActionForm action={actions.finishVisit} hidden={{ id }} submit="End visit" variant="outline" />
          )}
        </CardContent>
      </Card>
      {!!papers.length && (
        <Card>
          <CardHeader><CardTitle>Print again</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-4 text-sm">
            {papers.map((e) => <Link key={e.id} className="underline" prefetch={false} href={`/print/encounters/${e.id}/prescription`}>Prescription, {e.department.name}</Link>)}
          </CardContent>
        </Card>
      )}
      {visit.encounters && (
        <Card>
          <CardHeader><CardTitle>Encounters in this visit</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <ul className="divide-y" aria-label="Encounters in this visit">
              {visit.encounters.map((e) => (
                <li key={e.id} className="flex flex-wrap gap-3 py-1">
                  <Link className="font-mono underline" href={`/opd/encounters/${e.id}`}>{e.encounterNumber}</Link>
                  <span>{e.department.name}</span>
                  <span>{e.provider?.name ?? "No doctor yet"}</span>
                  <span>{ENCOUNTER_LABEL[e.status]}</span>
                </li>
              ))}
              {!visit.encounters.length && <li className="py-1 text-muted-foreground">None you can open.</li>}
            </ul>
            {open && departments.length > 0 && (
              <ActionForm action={actions.newEncounter} hidden={{ visitId: id }} submit="Add encounter" variant="outline">
                <SelectField label="Department for the new encounter" name="departmentId">
                  {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </SelectField>
              </ActionForm>
            )}
          </CardContent>
        </Card>
      )}
    </>
  );
}
