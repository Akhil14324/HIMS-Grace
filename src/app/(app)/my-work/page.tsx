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
import { Requests } from "@/modules/work/components/requests";
import { myTasks } from "@/modules/work/service";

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

  const tasks = branch && permits(actor, "work-item", "read") ? await myTasks(actor, branch.id) : null;

  return (
    <>
      <PageHeader title="My Work" description={`Today${branch ? ` at ${branch.name}` : ""}.`}><Link className="text-sm underline" href="/my-work/shifts">My shifts and leave</Link></PageHeader>
      {!queue && !appointments && !tasks && <p className="text-sm">Your role has no queue or appointments to show.</p>}
      {tasks && (
        <>
          <Link className="text-sm underline" href="/my-work/queue">Department queues</Link>
          <Card>
            <CardHeader><CardTitle>My department&apos;s tasks</CardTitle></CardHeader>
            <CardContent><Requests rows={tasks.incoming} label="My department's tasks" empty="Nothing is waiting for your department." showPatient /></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Requests I raised</CardTitle><CardDescription>Last 30 days</CardDescription></CardHeader>
            <CardContent><Requests rows={tasks.raised} label="Requests I raised" empty="You have not requested a service." showPatient /></CardContent>
          </Card>
        </>
      )}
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
