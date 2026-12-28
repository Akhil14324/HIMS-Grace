import { randomUUID } from "node:crypto";
import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { AreaField, Choose, Labels, More, row, Section } from "@/components/shared/sections";
import { Badge } from "@/components/ui/badge";
import { requireActor } from "@/modules/access/current";
import { holdsAt } from "@/modules/access/input";
import { branchesWith, permits } from "@/modules/access/service";
import { clock, dateTimeIn, localParts } from "@/modules/appointments/policy";
import { dayText } from "@/modules/consultation/policy";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { openDepartments } from "@/modules/organization/service";
import * as actions from "@/modules/quality/actions";
import { QUALITY_ROLES, QualityNav } from "@/modules/quality/components/parts";
import { EXPOSURE_LABEL } from "@/modules/quality/policy";
import { exposures, keepsQuality } from "@/modules/quality/service";

export const metadata: Metadata = { title: "Staff exposed" };

export default async function ExposuresPage() {
  await requireUser();
  const actor = await requireActor();
  const branch = permits(actor, "quality", "read") ? await shownBranch(await branchesWith(actor, "quality", "read")) : null;
  if (!branch) return <AccessDenied title="Staff exposed" needs={QUALITY_ROLES} />;
  const [rows, departments] = await Promise.all([exposures(actor, branch.id), openDepartments([branch.id])]);
  const { date, minute } = localParts(new Date(), branch.timezone), now = `${date}T${clock(minute)}`;
  return (
    <>
      <PageHeader title="Staff exposed to infection" description="Needle injuries, splashes and similar. Only the Quality Officer, the Hospital Admin and whoever reported it see a report."><QualityNav keeps={keepsQuality(actor, branch)} /></PageHeader>
      {holdsAt(actor, "quality", "create", branch) && (
        <Section title="Report"><ActionForm action={actions.reportExposure} hidden={{ branchId: branch.id, requestKey: randomUUID() }} submit="Report" keep="until-saved" className={row}>
          <TextField label="Who was exposed" name="personName" required maxLength={120} /><SelectField label="Department" name="departmentId" defaultValue=""><Choose first="None" rows={departments} /></SelectField>
          <SelectField label="How" name="kind" required defaultValue=""><option value="" disabled>Choose…</option><Labels of={EXPOSURE_LABEL} /></SelectField><TextField label="When" name="occurredAt" type="datetime-local" max={now} required defaultValue={now} className="w-52" /><TextField label="Follow-up on" name="followUpOn" type="date" className="w-40" />
          <AreaField label="What happened" name="description" required /><AreaField label="What was done" name="actionTaken" rows={2} maxLength={1000} />
        </ActionForm></Section>
      )}
      <Section title={`Reports (${rows.length})`}>
        <ul className="divide-y" aria-label="Exposures">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-col gap-1 py-3">
              <p className="flex flex-wrap items-center gap-2"><Badge variant={r.closedAt ? "outline" : "default"}>{r.closedAt ? "Closed" : "Open"}</Badge><span className="font-medium">{r.personName}</span><span>{EXPOSURE_LABEL[r.kind]}</span><span className="text-muted-foreground">{[r.number, dateTimeIn(r.occurredAt, branch.timezone), r.department?.name].filter(Boolean).join(" · ")}</span></p>
              <p className="whitespace-pre-wrap">{r.description}</p>{r.actionTaken && <p>Done: {r.actionTaken}</p>}{r.followUpOn && !r.closedAt && <p className="font-medium">Follow-up on {dayText(r.followUpOn.toISOString().slice(0, 10))}</p>}{r.closeNote && <p>Ended: {r.closeNote}</p>}
              {r.mayClose && <More label="Close"><ActionForm action={actions.closeExposure} hidden={{ id: r.id, version: r.version }} submit="Close" variant="outline" className={row}><TextField label="How it ended" name="note" required maxLength={1000} className="w-96 max-w-full" /></ActionForm></More>}
            </li>
          ))}
          {!rows.length && <li className="py-2 text-muted-foreground">None.</li>}
        </ul>
      </Section>
    </>
  );
}
