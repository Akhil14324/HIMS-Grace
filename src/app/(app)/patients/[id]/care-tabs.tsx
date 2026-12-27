import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { permits, type Actor } from "@/modules/access/service";
import { AppointmentTable } from "@/modules/appointments/components/list";
import { dateTimeIn } from "@/modules/appointments/policy";
import { listAppointments } from "@/modules/appointments/service";
import { ENCOUNTER_LABEL, VISIT_STATUS_LABEL, VISIT_TYPE_LABEL } from "@/modules/care/policy";
import { listEncounters, listVisits } from "@/modules/care/service";
import { Requests } from "@/modules/work/components/requests";
import { listPatientRequests } from "@/modules/work/service";

const TABS = [["overview", "Overview"], ["appointments", "Appointments"], ["visits", "Visits"], ["requests", "Service requests"], ["results", "Results"]] as const;

export function PatientTabs({ id, current }: { id: string; current: (typeof TABS)[number][0] }) {
  return (
    <nav aria-label="Patient sections" className="flex gap-4 border-b pb-2 text-sm">
      {TABS.map(([tab, label]) => (
        <Link
          key={tab}
          href={tab === "overview" ? `/patients/${id}` : `/patients/${id}?tab=${tab}`}
          aria-current={tab === current ? "page" : undefined}
          className={tab === current ? "font-semibold" : "text-muted-foreground underline"}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

export async function AppointmentsTab({ actor, patientId }: { actor: Actor; patientId: string }) {
  if (!permits(actor, "appointment", "read")) return <p className="text-sm">Your role does not show appointments.</p>;
  const rows = await listAppointments(actor, { patientId, newestFirst: true });
  return (
    <>
      <div className="flex flex-wrap gap-4 text-sm">
        {permits(actor, "appointment", "create") && <Link className="underline" href={`/appointments/new?patient=${patientId}`}>Book appointment</Link>}
        {permits(actor, "visit", "create") && <Link className="underline" href={`/appointments/walk-in?patient=${patientId}`}>Walk-in check-in</Link>}
      </div>
      <AppointmentTable rows={rows} label="Appointment history" />
    </>
  );
}

export async function RequestsTab({ actor, patientId }: { actor: Actor; patientId: string }) {
  if (!permits(actor, "work-item", "read")) return <p className="text-sm">Your role does not show service requests.</p>;
  const rows = await listPatientRequests(actor, patientId);
  return <Requests rows={rows} label="Service requests" empty="No service request you can open." />;
}

export async function VisitsTab({ actor, patientId }: { actor: Actor; patientId: string }) {
  if (!permits(actor, "visit", "read")) return <p className="text-sm">Your role does not show visits.</p>;
  const visits = await listVisits(actor, patientId);
  const encounters = permits(actor, "encounter", "read") ? await listEncounters(actor, patientId) : null;
  return (
    <>
      <Card>
        <CardHeader><CardTitle>Visits</CardTitle></CardHeader>
        <CardContent>
          <Table aria-label="Visit history">
            <TableHeader>
              <TableRow>
                <TableHead>Visit ID</TableHead><TableHead>Type</TableHead><TableHead>Department</TableHead>
                <TableHead>Doctor</TableHead><TableHead>Started</TableHead><TableHead>Ended</TableHead><TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visits.map((v) => (
                <TableRow key={v.id}>
                  <TableCell><Link className="font-mono underline" href={`/opd/visits/${v.id}`}>{v.visitNumber}</Link></TableCell>
                  <TableCell>{VISIT_TYPE_LABEL[v.type]}{v.walkIn ? " · walk-in" : ""}</TableCell>
                  <TableCell>{v.department?.name ?? "—"}</TableCell>
                  <TableCell>{v.provider?.name ?? "—"}</TableCell>
                  <TableCell>{dateTimeIn(v.startedAt, v.branch.timezone)}</TableCell>
                  <TableCell>{v.endedAt ? dateTimeIn(v.endedAt, v.branch.timezone) : "—"}</TableCell>
                  <TableCell><Badge variant="secondary">{VISIT_STATUS_LABEL[v.status]}</Badge></TableCell>
                </TableRow>
              ))}
              {!visits.length && <TableRow><TableCell colSpan={7} className="text-muted-foreground">No visit you can open.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {encounters && (
        <Card>
          <CardHeader><CardTitle>Encounters</CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y text-sm" aria-label="Encounter history">
              {encounters.map((e) => (
                <li key={e.id} className="flex flex-wrap gap-3 py-1">
                  <Link className="font-mono underline" href={`/opd/encounters/${e.id}`}>{e.encounterNumber}</Link>
                  <span>{e.department.name}</span>
                  <span>{e.provider?.name ?? "No doctor yet"}</span>
                  <span>{dateTimeIn(e.startedAt, e.department.branch.timezone)}</span>
                  <span>{ENCOUNTER_LABEL[e.status]}</span>
                </li>
              ))}
              {!encounters.length && <li className="py-1 text-muted-foreground">No encounter you can open.</li>}
            </ul>
          </CardContent>
        </Card>
      )}
    </>
  );
}
