import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

import { dateTimeIn, STATUS_LABEL, timeIn } from "../policy";
import type { listAppointments } from "../service";

type Row = Awaited<ReturnType<typeof listAppointments>>[number];

/** A patient the role does not open is shown without name or number. */
export const patientText = (a: { patient: { name: string; uhid: string } | null }) =>
  a.patient ? `${a.patient.name} · ${a.patient.uhid}` : "Patient not open to your role";

export function AppointmentTable({ rows, label = "Appointments", withDate = true }: { rows: Row[]; label?: string; withDate?: boolean }) {
  return (
    <Table aria-label={label}>
      <TableHeader>
        <TableRow>
          <TableHead>{withDate ? "When" : "Time"}</TableHead>
          <TableHead>Appointment</TableHead>
          <TableHead>Patient</TableHead>
          <TableHead>Department</TableHead>
          <TableHead>Doctor</TableHead>
          <TableHead>Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((a) => (
          <TableRow key={a.id}>
            <TableCell>{(withDate ? dateTimeIn : timeIn)(a.scheduledStart, a.department.branch.timezone)}</TableCell>
            <TableCell><Link className="font-mono underline" href={`/appointments/${a.id}`}>{a.number}</Link></TableCell>
            <TableCell>{patientText(a)}</TableCell>
            <TableCell>{a.department.name}</TableCell>
            <TableCell>{a.provider?.name ?? "—"}</TableCell>
            <TableCell><Badge variant="secondary">{STATUS_LABEL[a.status]}</Badge></TableCell>
          </TableRow>
        ))}
        {!rows.length && <TableRow><TableCell colSpan={6} className="text-muted-foreground">No appointments.</TableCell></TableRow>}
      </TableBody>
    </Table>
  );
}
