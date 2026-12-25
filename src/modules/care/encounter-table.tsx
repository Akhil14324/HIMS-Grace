import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { timeIn } from "@/modules/appointments/policy";

import { ENCOUNTER_LABEL } from "./policy";
import type { listDepartmentEncounters } from "./service";

export function EncounterTable({ rows, label = "Encounters" }: { rows: Awaited<ReturnType<typeof listDepartmentEncounters>>; label?: string }) {
  return (
    <Table aria-label={label}>
      <TableHeader>
        <TableRow>
          <TableHead>Encounter ID</TableHead><TableHead>Patient</TableHead><TableHead>Department</TableHead>
          <TableHead>Doctor</TableHead><TableHead>Time</TableHead><TableHead>Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((e) => (
          <TableRow key={e.id}>
            <TableCell><Link className="font-mono underline" href={`/opd/encounters/${e.id}`}>{e.encounterNumber}</Link></TableCell>
            <TableCell>{e.patient ? `${e.patient.name} · ${e.patient.uhid}` : "Patient not open to your role"}</TableCell>
            <TableCell>{e.department.name}</TableCell>
            <TableCell>{e.provider?.name ?? "—"}</TableCell>
            <TableCell>{timeIn(e.startedAt, e.department.branch.timezone)}</TableCell>
            <TableCell><Badge variant="secondary">{ENCOUNTER_LABEL[e.status]}</Badge></TableCell>
          </TableRow>
        ))}
        {!rows.length && <TableRow><TableCell colSpan={6} className="text-muted-foreground">No encounters.</TableCell></TableRow>}
      </TableBody>
    </Table>
  );
}
