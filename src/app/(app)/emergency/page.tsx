import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField } from "@/components/shared/fields";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { waited } from "@/modules/inpatient/policy";
import { emergencyList, mayAdmit } from "@/modules/inpatient/service";
import { shownBranch } from "@/modules/organization/current";
import { setPriority } from "@/modules/queue/actions";
import { PRIORITY_LABEL } from "@/modules/queue/policy";

export const metadata: Metadata = { title: "Emergency" };

export default async function EmergencyPage() {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "visit", "read")) return <AccessDenied title="Emergency" needs="Emergency visits need a role with access to visits, such as Doctor, Nurse or Receptionist." />;
  const branch = await shownBranch(await branchesWith(actor, "visit", "read"));
  if (!branch) return <AccessDenied title="Emergency" needs="Your role opens no branch." />;
  const rows = await emergencyList(actor, branch);
  const now = new Date();
  const clinical = permits(actor, "encounter", "read");
  return (
    <>
      <LiveRefresh topics={["queue", "bed"]} branch={branch.id} />
      <PageHeader title="Emergency" description={`${branch.name}. Today's emergency visits and any still open, most urgent first.`}>
        {permits(actor, "visit", "create") && permits(actor, "patient", "create") && <Link className="text-sm underline" href="/appointments/walk-in">New arrival</Link>}
      </PageHeader>
      <Card>
        <CardContent>
          <ul aria-label="Emergency visits" className="divide-y text-sm">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3">
                <div className="min-w-0 flex-1 basis-72">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {r.patient ? <Link className="underline" href={`/patients/${r.patient.id}`}>{r.patient.name} · {r.patient.uhid}</Link> : "Patient not open to your role"}
                    <Badge variant={r.triaged && r.entry!.priority !== "ROUTINE" ? "destructive" : "outline"}>{r.triaged ? PRIORITY_LABEL[r.entry!.priority] : "Not triaged"}</Badge>
                    {r.isMedicoLegal && <Badge variant="destructive">Medico-legal</Badge>}
                    {r.isAdmitted && <Badge variant="secondary">Admitted</Badge>}
                  </p>
                  <p className="text-muted-foreground">
                    {r.department} · arrived {dateTimeIn(r.arrivedAt, branch.timezone)} · {r.seenAt ? `seen after ${waited(r.arrivedAt, r.seenAt)}${r.doctor ? ` by ${r.doctor}` : ""}` : r.status === "OPEN" ? <strong className="text-foreground">waiting {waited(r.arrivedAt, now)}</strong> : "left"}
                  </p>
                </div>
                <div className="flex flex-wrap items-end gap-3">
                  {r.mayTriage && (
                    <ActionForm keep action={setPriority} hidden={{ id: r.entry!.id, version: r.entry!.version }} submit="Set" variant="outline">
                      <SelectField key={r.entry!.version} label="Urgency" name="priority" defaultValue={r.entry!.priority} className="h-8 rounded-md border border-input bg-background px-2 text-sm font-normal">
                        <option value="EMERGENCY">Emergency</option><option value="URGENT">Urgent</option><option value="ROUTINE">Routine</option>
                      </SelectField>
                    </ActionForm>
                  )}
                  {clinical && r.encounterId && <Link className="leading-8 underline" href={`/opd/encounters/${r.encounterId}`}>Consultation</Link>}
                  {clinical && <Link className="leading-8 underline" href={`/emergency/cases/${r.id}`}>{r.isMedicoLegal ? "Medico-legal form" : "Mark medico-legal"}</Link>}
                  {r.admissionId ? <Link className="leading-8 underline" href={`/ipd/admissions/${r.admissionId}`}>Admission</Link>
                    : r.patient && !r.isAdmitted && mayAdmit(actor, branch.id) && <Link aria-label={`Admit ${r.patient.name}`} className="inline-flex h-8 items-center rounded-md bg-primary px-3 font-medium text-primary-foreground" href={`/ipd/admit?patient=${r.patient.id}`}>Admit</Link>}
                </div>
              </li>
            ))}
            {!rows.length && <li className="py-2 text-muted-foreground">No emergency visits today.</li>}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
