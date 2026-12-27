import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { dischargesInProgress } from "@/modules/discharge/service";
import { requireUser } from "@/modules/identity/service";
import { InpatientNav } from "@/modules/inpatient/components/nav";
import { waited } from "@/modules/nursing/policy";
import { shownBranch } from "@/modules/organization/current";

export const metadata: Metadata = { title: "Discharges" };

export default async function DischargesPage() {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "admission", "read")) return <AccessDenied title="Discharges" needs="Discharges need a role such as Nurse, Doctor, Billing Executive or Hospital Admin." />;
  const branch = await shownBranch(await branchesWith(actor, "admission", "read"));
  if (!branch) return <AccessDenied title="Discharges" needs="Your role opens no branch." />;
  const { waiting, done, now, timezone } = await dischargesInProgress(actor, branch.id);
  const who = (r: (typeof waiting)[number]) => (
    <p><Link className="font-medium underline" href={`/ipd/admissions/${r.id}?tab=discharge`}>{r.patient?.name ?? r.number}</Link> <span className="text-muted-foreground">{r.patient?.uhid} · {r.bed && `${r.bed.location.name}, ${r.bed.code}`} · {r.doctor}</span></p>
  );
  return (
    <>
      <LiveRefresh topics={["ward", "bed", "billing", "pharmacy"]} branch={branch.id} />
      <PageHeader title="Discharges" description="Time runs from the doctor's decision until the patient leaves."><InpatientNav actor={actor} /></PageHeader>
      <Card>
        <CardHeader><CardTitle>In progress ({waiting.length})</CardTitle></CardHeader>
        <CardContent className="text-sm">
          {waiting.length ? (
            <ul className="divide-y" aria-label="Discharges in progress">
              {waiting.map((r) => (
                <li key={r.id} className="grid gap-2 py-3 sm:grid-cols-[7rem_1fr]">
                  <p className="text-lg font-semibold">{waited(r.decidedAt, now)}</p>
                  <div className="flex flex-col gap-1">
                    {who(r)}
                    {r.waitsFor.length ? <ul className="flex flex-col gap-1">{r.waitsFor.map((s) => <li key={s.step}><Badge variant="outline">Waiting</Badge> {s.label}{s.detail && <span className="text-muted-foreground">: {s.detail}</span>}{s.delayReason && <span> · {s.delayReason}</span>}</li>)}</ul> : <Badge variant="secondary">Ready to leave</Badge>}
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="text-muted-foreground">No discharge is under way.</p>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Left today ({done.length})</CardTitle></CardHeader>
        <CardContent className="text-sm">
          {done.length ? <ul className="divide-y" aria-label="Discharged today">{done.map((r) => <li key={r.id} className="py-2">{who(r)}<p>Left {dateTimeIn(r.dischargedAt!, timezone)}, {waited(r.decidedAt, r.dischargedAt!)} after the decision</p></li>)}</ul>
            : <p className="text-muted-foreground">Nobody has been discharged today.</p>}
        </CardContent>
      </Card>
    </>
  );
}
