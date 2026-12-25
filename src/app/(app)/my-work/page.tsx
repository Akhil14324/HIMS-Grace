import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { ownSessions } from "@/modules/appointments/availability";
import { AppointmentTable } from "@/modules/appointments/components/list";
import { addDays, clock, localParts, UPCOMING, WEEKDAYS, zonedTime } from "@/modules/appointments/policy";
import { listAppointments } from "@/modules/appointments/service";
import { EncounterTable } from "@/modules/care/encounter-table";
import { listDepartmentEncounters } from "@/modules/care/service";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";
import { QueueTable } from "@/modules/queue/components/queue-table";
import { listQueue } from "@/modules/queue/service";

export const metadata: Metadata = { title: "My Work" };

export default async function MyWorkPage() {
  await requireUser();
  const actor = await requireActor();
  const branch = await shownBranch(await myBranches(actor));
  const day = branch ? localParts(new Date(), branch.timezone).date : "";
  const period = branch && { from: zonedTime(day, 0, branch.timezone), to: zonedTime(addDays(day, 1), 0, branch.timezone) };
  const queue = branch && permits(actor, "visit", "read")
    ? await listQueue(actor, { branchId: branch.id, timeZone: branch.timezone }) : null;
  const encounters = branch && period && permits(actor, "encounter", "read")
    ? (await listDepartmentEncounters(actor, { branchId: branch.id, ...period })).filter((e) => e.status === "PLANNED" || e.status === "IN_PROGRESS") : null;
  const appointments = branch && period && permits(actor, "appointment", "read")
    ? (await listAppointments(actor, { branchId: branch.id, ...period })).filter((a) => UPCOMING.includes(a.status)) : null;
  const sessions = permits(actor, "encounter", "approve") ? await ownSessions(actor) : null;

  return (
    <>
      <PageHeader title="My Work" description={`Today${branch ? ` at ${branch.name}` : ""}. Department tasks and orders are not built yet.`} />
      {!queue && !appointments && <p className="text-sm">Your role has no queue or appointments to show.</p>}
      {encounters && (
        <Card>
          <CardHeader><CardTitle>Open encounters</CardTitle></CardHeader>
          <CardContent><EncounterTable rows={encounters} label="Open encounters" /></CardContent>
        </Card>
      )}
      {queue && (
        <Card>
          <CardHeader>
            <CardTitle>Queue</CardTitle>
            <CardDescription><Link className="underline" href="/appointments/queue">Open the full queue</Link></CardDescription>
          </CardHeader>
          <CardContent><QueueTable actor={actor} rows={queue} /></CardContent>
        </Card>
      )}
      {appointments && (
        <Card>
          <CardHeader><CardTitle>Still to arrive today</CardTitle></CardHeader>
          <CardContent><AppointmentTable rows={appointments} label="Still to arrive today" withDate={false} /></CardContent>
        </Card>
      )}
      {sessions && (
        <Card>
          <CardHeader><CardTitle>My consultation times</CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y text-sm" aria-label="My consultation times">
              {sessions.map((s) => (
                <li key={s.id} className="py-1">
                  {WEEKDAYS[s.weekday]} {clock(s.startMinute)}–{clock(s.endMinute)} · {s.department.name} · {s.department.branch.name}
                </li>
              ))}
              {!sessions.length && <li className="py-1 text-muted-foreground">None set. A Hospital Admin sets them.</li>}
            </ul>
          </CardContent>
        </Card>
      )}
    </>
  );
}
