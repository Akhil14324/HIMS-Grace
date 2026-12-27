import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { permits, type Actor } from "@/modules/access/service";
import { AppointmentTable } from "@/modules/appointments/components/list";
import { dateTimeIn } from "@/modules/appointments/policy";
import { listAppointments } from "@/modules/appointments/service";
import { rupees, type Amount } from "@/modules/billing/money";
import { accountsOfPatient } from "@/modules/billing/views";
import { ENCOUNTER_LABEL, VISIT_STATUS_LABEL, VISIT_TYPE_LABEL } from "@/modules/care/policy";
import { listEncounters, listVisits } from "@/modules/care/service";
import { notesOf } from "@/modules/consultation/service";
import { PrescriptionLines } from "@/modules/prescribing/components/lines";
import { prescriptionsOf } from "@/modules/prescribing/service";
import { Requests } from "@/modules/work/components/requests";
import { listPatientRequests } from "@/modules/work/service";

const TABS = [["overview", "Overview"], ["appointments", "Appointments"], ["visits", "Visits"], ["requests", "Service requests"], ["results", "Results"], ["papers", "Papers brought"], ["prescriptions", "Prescriptions"], ["notes", "Notes"], ["bills", "Bills"]] as const;

export function PatientTabs({ id, current }: { id: string; current: (typeof TABS)[number][0] }) {
  return (
    <nav aria-label="Patient sections" className="flex flex-wrap gap-4 border-b pb-2 text-sm">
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

export async function BillsTab({ actor, patientId }: { actor: Actor; patientId: string }) {
  if (!permits(actor, "billing", "read")) return <p className="text-sm">Your role does not show bills.</p>;
  const rows = await accountsOfPatient(actor, patientId);
  return (
    <Card>
      <CardHeader><CardTitle>Accounts</CardTitle><CardDescription>One for each visit. Open one for its charges, bills and payments.</CardDescription></CardHeader>
      <CardContent>
        <Table aria-label="Accounts">
          <TableHeader><TableRow><TableHead>Account</TableHead><TableHead>Visit</TableHead><TableHead>Opened</TableHead><TableHead>Who pays</TableHead><TableHead className="text-right">Charged</TableHead><TableHead className="text-right">Patient</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.map((a) => (
              <TableRow key={a.id}>
                <TableCell><Link className="font-mono underline" href={`/billing/accounts/${a.id}`}>{a.number}</Link> {a.status === "CLOSED" && <Badge variant="outline">Closed</Badge>}</TableCell>
                <TableCell>{a.visit ? VISIT_TYPE_LABEL[a.visit.type] : "Counter sale"} · {a.branch.name}</TableCell>
                <TableCell>{dateTimeIn(a.createdAt, a.branch.timezone)}</TableCell>
                <TableCell>{a.payer ?? "Patient"}</TableCell>
                <TableCell className="text-right tabular-nums">{rupees(a.charged)}</TableCell>
                <TableCell className="text-right tabular-nums">{owesText(a.owes)}</TableCell>
              </TableRow>
            ))}
            {!rows.length && <TableRow><TableCell colSpan={6} className="text-muted-foreground">No account you can open.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/** What the patient owes, in words, or what they have paid in advance. */
export const owesText = (owes: Amount) => (owes.isZero() ? "Nothing owed" : owes.gt(0) ? `Owes ${rupees(owes)}` : `Paid ahead ${rupees(owes.negated())}`);

export async function RequestsTab({ actor, patientId }: { actor: Actor; patientId: string }) {
  if (!permits(actor, "work-item", "read")) return <p className="text-sm">Your role does not show service requests.</p>;
  const rows = await listPatientRequests(actor, patientId);
  return <Requests rows={rows} label="Service requests" empty="No service request you can open." />;
}

const mayReadCare = (actor: Actor) => permits(actor, "encounter", "read") && permits(actor, "clinical-history", "read");

export async function PrescriptionsTab({ actor, patientId }: { actor: Actor; patientId: string }) {
  if (!mayReadCare(actor) && !permits(actor, "dispensing", "read")) return <p className="text-sm">Your role does not show prescriptions.</p>;
  const rows = (await prescriptionsOf(actor, { patientId })).filter((p) => p.status === "ISSUED" || p.status === "REPLACED");
  if (!rows.length) return <p className="text-sm text-muted-foreground">No prescription you can open.</p>;
  return rows.map((p) => (
    <Card key={p.id}>
      <CardHeader>
        <CardTitle>{p.number} · {dateTimeIn(p.issuedAt ?? p.createdAt, p.branch.timezone)}</CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-2">
          {p.doctor.name}{p.encounter && ` · ${p.encounter.department.name}`}{p.admissionId && " · in-patient"} {p.status === "REPLACED" && <Badge variant="outline">Replaced</Badge>}
          {p.encounterId && p.status === "ISSUED" && <Link className="underline" prefetch={false} href={`/print/encounters/${p.encounterId}/prescription`}>Print</Link>}
        </CardDescription>
      </CardHeader>
      <CardContent><PrescriptionLines lines={p.lines} path={`/patients/${patientId}`} /></CardContent>
    </Card>
  ));
}

export async function NotesTab({ actor, patientId }: { actor: Actor; patientId: string }) {
  if (!mayReadCare(actor)) return <p className="text-sm">Your role does not show consultation notes.</p>;
  const rows = await notesOf(actor, patientId);
  return (
    <Card>
      <CardHeader><CardTitle>Consultation notes</CardTitle></CardHeader>
      <CardContent>
        <ul className="divide-y text-sm" aria-label="Consultation notes">
          {rows.map((n) => (
            <li key={n.encounterId} className="py-2">
              <Link className="font-medium underline" href={`/clinical/notes/${n.encounterId}`}>{dateTimeIn(n.at, n.zone)} · {n.department}</Link>
              <span className="block text-muted-foreground">{n.diagnoses.join(", ") || "No diagnosis recorded"} · {n.doctor}{n.versions > 1 && " · corrected"}</span>
            </li>
          ))}
          {!rows.length && <li className="text-muted-foreground">No signed note you can open.</li>}
        </ul>
      </CardContent>
    </Card>
  );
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
