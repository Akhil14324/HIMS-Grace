/** Bookings as a table, one day drawn to scale, and a week. */
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { BookingStatus } from "@/generated/prisma/enums";
import { addDays, dateTimeIn, localParts, timeIn } from "@/modules/appointments/policy";

import { onScale, STATUS_LABEL } from "../policy";
import type { BookingRow, theatreBoard } from "../service";

type Board = Awaited<ReturnType<typeof theatreBoard>>;
const TONE: Record<BookingStatus, "default" | "secondary" | "outline"> = { BOOKED: "secondary", IN_THEATRE: "default", RECOVERY: "default", COMPLETED: "outline", CANCELLED: "outline" };
export const StatusBadge = ({ status }: { status: BookingStatus }) => <Badge variant={TONE[status]}>{STATUS_LABEL[status]}</Badge>;

export function BookingTable({ rows, zone, label, empty, withDate = false }: { rows: BookingRow[]; zone: string; label: string; empty: string; withDate?: boolean }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <Table aria-label={label}>
      <TableHeader><TableRow><TableHead>Time</TableHead><TableHead>Patient</TableHead><TableHead>Surgery</TableHead><TableHead>Team</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
      <TableBody>
        {rows.map((b) => (
          <TableRow key={b.id}>
            <TableCell className="align-top">{withDate ? dateTimeIn(b.scheduledStart, zone) : `${timeIn(b.scheduledStart, zone)}–${timeIn(b.scheduledEnd, zone)}`}<span className="block text-muted-foreground">{b.theatre.name}</span></TableCell>
            <TableCell className="align-top"><Link className="font-medium underline" href={`/operation-theatre/${b.id}`}>{b.patient?.name ?? b.number}</Link><span className="block text-muted-foreground">{b.patient?.uhid}</span></TableCell>
            <TableCell className="align-top whitespace-normal">{b.surgeries}{b.isReturnToTheatre && <span className="block text-muted-foreground">Return to theatre</span>}</TableCell>
            <TableCell className="align-top">{b.surgeon}{b.anaesthetist && <span className="block text-muted-foreground">Anaesthetist: {b.anaesthetist}</span>}</TableCell>
            <TableCell className="align-top"><StatusBadge status={b.status} /></TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** Each theatre as a bar from the first to the last hour that matters, at least 07:00 to 20:00. */
export function DayCalendar({ board, zone, date }: { board: Board; zone: string; date: string }) {
  const minute = (at: Date) => { const p = localParts(at, zone); return p.date < date ? 0 : p.date > date ? 1440 : p.minute; };
  const live = board.bookings.filter((b) => b.status !== "CANCELLED");
  const times = [...live, ...board.occupied];
  const from = Math.min(420, ...times.map((b) => Math.floor(minute(b.scheduledStart) / 60) * 60)), to = Math.max(1200, ...times.map((b) => Math.ceil(minute(b.scheduledEnd) / 60) * 60));
  const hours = Array.from({ length: Math.ceil((to - from) / 120) }, (_, i) => from + i * 120);
  const at = (b: { scheduledStart: Date; scheduledEnd: Date }) => { const { left, width } = onScale(minute(b.scheduledStart), minute(b.scheduledEnd), from, to); return { left: `${left}%`, width: `${width}%` }; };
  const box = "absolute inset-y-1 overflow-hidden rounded px-2 py-1 text-xs leading-tight";
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Theatres on this day">
      <div className="min-w-[640px] text-sm">
        <div className="ml-36 flex h-5 text-xs text-muted-foreground" aria-hidden>
          {hours.map((h) => <span key={h} style={{ width: `${(Math.min(120, to - h) / (to - from)) * 100}%` }}>{String(h / 60).padStart(2, "0")}:00</span>)}
        </div>
        {board.theatres.map((t) => (
          <div key={t.id} className="flex border-t">
            <div className="w-36 shrink-0 py-3 pr-2 font-medium">{t.name}</div>
            <div className="relative h-14 flex-1">
              {live.filter((b) => b.theatreId === t.id).map((b) => (
                <Link key={b.id} href={`/operation-theatre/${b.id}`} style={at(b)} className={`${box} border bg-secondary text-secondary-foreground hover:underline`}
                  title={`${timeIn(b.scheduledStart, zone)}–${timeIn(b.scheduledEnd, zone)} · ${b.surgeries}`}>
                  <span className="block truncate font-medium">{timeIn(b.scheduledStart, zone)} {b.patient?.name ?? b.number}</span><span className="block truncate">{b.surgeries}</span>
                </Link>
              ))}
              {board.occupied.filter((b) => b.theatreId === t.id).map((b) => (
                <span key={b.scheduledStart.toISOString()} style={at(b)} className={`${box} border border-dashed text-muted-foreground`}>{timeIn(b.scheduledStart, zone)}–{timeIn(b.scheduledEnd, zone)} Booked</span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function WeekCalendar({ board, zone, monday }: { board: Board; zone: string; monday: string }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const on = (b: { scheduledStart: Date }) => localParts(b.scheduledStart, zone).date;
  return (
    <Table aria-label="Week by theatre" className="min-w-[900px] table-fixed">
      <TableHeader><TableRow><TableHead className="w-36">Theatre</TableHead>{days.map((d) => (
        <TableHead key={d}><Link className="underline" href={`/operation-theatre?date=${d}`}>{new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}</Link></TableHead>
      ))}</TableRow></TableHeader>
      <TableBody>
        {board.theatres.map((t) => (
          <TableRow key={t.id}>
            <TableCell className="align-top font-medium">{t.name}</TableCell>
            {days.map((d) => (
              <TableCell key={d} className="space-y-1 align-top whitespace-normal">
                {[
                  ...board.bookings.filter((b) => b.theatreId === t.id && b.status !== "CANCELLED" && on(b) === d).map((b) => ({ start: b.scheduledStart, node: (
                    <Link key={b.id} href={`/operation-theatre/${b.id}`} className="block rounded border bg-secondary px-2 py-1 text-xs hover:underline"><span className="font-medium">{timeIn(b.scheduledStart, zone)}–{timeIn(b.scheduledEnd, zone)}</span><span className="block">{b.surgeries}</span></Link>
                  ) })),
                  ...board.occupied.filter((b) => b.theatreId === t.id && on(b) === d).map((b) => ({ start: b.scheduledStart, node: (
                    <span key={b.scheduledStart.toISOString()} className="block rounded border border-dashed px-2 py-1 text-xs text-muted-foreground">{timeIn(b.scheduledStart, zone)}–{timeIn(b.scheduledEnd, zone)} Booked</span>
                  ) })),
                ].sort((x, y) => x.start.getTime() - y.start.getTime()).map((x) => x.node)}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
