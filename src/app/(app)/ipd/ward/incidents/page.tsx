import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { clock, dateTimeIn, localParts } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { InpatientNav } from "@/modules/inpatient/components/nav";
import { reviewIncident } from "@/modules/nursing/actions";
import { AreaField, IncidentForm, More } from "@/modules/nursing/components/parts";
import { INCIDENT_LABEL } from "@/modules/nursing/policy";
import { listIncidents, opensIncidents } from "@/modules/nursing/service";
import { shownBranch } from "@/modules/organization/current";

export const metadata: Metadata = { title: "Incidents" };

export default async function IncidentsPage() {
  await requireUser();
  const actor = await requireActor();
  if (!opensIncidents(actor)) return <AccessDenied title="Incidents" needs="Incidents are reported by people who work with patients, and reviewed by a Hospital Admin or the Department Manager." />;
  const branch = await shownBranch(await branchesWith(actor, "work-item", "read"));
  if (!branch) return <AccessDenied title="Incidents" needs="Your role opens no branch." />;
  const rows = await listIncidents(actor, branch.id);
  const { date, minute } = localParts(new Date(), branch.timezone);
  return (
    <>
      <PageHeader title="Incidents" description="Falls, medicine errors, near misses and other events. You see what you reported and what you may review.">{permits(actor, "admission", "read") && <InpatientNav actor={actor} />}</PageHeader>
      {permits(actor, "work-item", "update") && (
        <Card><CardHeader><CardTitle>Report</CardTitle></CardHeader><CardContent>
          <More label="Report something that did not involve a patient on the ward"><IncidentForm hidden={{ branchId: branch.id }} now={`${date}T${clock(minute)}`} /></More>
        </CardContent></Card>
      )}
      <Card>
        <CardHeader><CardTitle>Reported</CardTitle></CardHeader>
        <CardContent className="text-sm">
          {rows.length ? (
            <ul className="divide-y" aria-label="Incidents">
              {rows.map((r) => (
                <li key={r.id} className="flex flex-col gap-1 py-3">
                  <p className="flex flex-wrap items-center gap-2"><Badge variant={r.reviewedAt ? "secondary" : "outline"}>{r.reviewedAt ? "Reviewed" : "Waiting for review"}</Badge><span className="font-medium">{INCIDENT_LABEL[r.kind]}</span>{r.severity}<span className="text-muted-foreground">{r.number} · {dateTimeIn(r.occurredAt, branch.timezone)}</span></p>
                  <p className="whitespace-pre-wrap">{r.description}</p>
                  {r.actionTaken && <p>Done: {r.actionTaken}</p>}
                  <p className="text-muted-foreground">{[r.department?.name, r.patient && `${r.patient.name} (${r.patient.uhid})`, `reported by ${r.reportedBy.name}`].filter(Boolean).join(" · ")}</p>
                  {r.reviewedAt && <p>Review by {r.reviewedBy}, {dateTimeIn(r.reviewedAt, branch.timezone)}: {r.reviewNote}</p>}
                  {r.mayReview && <More label="Review"><ActionForm action={reviewIncident} hidden={{ id: r.id, version: r.version }} submit="Save review" keep><AreaField label="What was found and decided" name="note" required maxLength={1000} /></ActionForm></More>}
                </li>
              ))}
            </ul>
          ) : <p className="text-muted-foreground">No incidents.</p>}
        </CardContent>
      </Card>
    </>
  );
}
