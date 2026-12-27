import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { addDays, isDate, localParts, timeIn, zonedTime } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";
import { Paper } from "@/modules/printing/components/paper";
import { letterheadOf } from "@/modules/printing/service";
import { ANAESTHESIA_LABEL, STATUS_LABEL } from "@/modules/theatre/policy";
import { mayOpenTheatre, theatreBoard } from "@/modules/theatre/service";

export const metadata: Metadata = { title: "Theatre list" };

export default async function TheatreListPrint({ searchParams }: PageProps<"/print/theatre/list">) {
  await requireUser();
  const actor = await requireActor();
  const branch = mayOpenTheatre(actor) ? await shownBranch(await myBranches(actor)) : null;
  if (!branch) return <main className="p-6"><AccessDenied title="Theatre list" needs="The theatre list is open to doctors and nurses." /></main>;
  const asked = (await searchParams).date;
  const zone = branch.timezone, date = typeof asked === "string" && isDate(asked) ? asked : localParts(new Date(), zone).date;
  const board = await theatreBoard(actor, { branchId: branch.id, from: zonedTime(date, 0, zone), to: zonedTime(addDays(date, 1), 0, zone) });
  const rows = board.bookings.filter((b) => b.status !== "CANCELLED");
  return (
    <Paper letterhead={await letterheadOf(branch.id, "theatre-list")} title="Theatre list" back={{ href: `/operation-theatre?date=${date}`, label: "Back to the calendar" }}>
      <p className="font-medium">{new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { dateStyle: "full", timeZone: "UTC" })}</p>
      <table className="w-full border-collapse text-left text-xs [&_td]:border [&_td]:border-black [&_td]:p-1 [&_td]:align-top [&_th]:border [&_th]:border-black [&_th]:p-1">
        <thead><tr><th>Time</th><th>Theatre</th><th>Patient</th><th>Surgery</th><th>Surgeon</th><th>Anaesthesia</th><th>Status</th></tr></thead>
        <tbody>
          {rows.map((b) => <tr key={b.id}><td>{timeIn(b.scheduledStart, zone)}–{timeIn(b.scheduledEnd, zone)}</td><td>{b.theatre.name}</td><td>{b.patient?.name}<br />{b.patient?.uhid}</td><td>{b.surgeries}<br />{b.diagnosis}</td><td>{b.surgeon}</td><td>{ANAESTHESIA_LABEL[b.anaesthesia]}<br />{b.anaesthetist}</td><td>{STATUS_LABEL[b.status]}</td></tr>)}
          {!rows.length && <tr><td colSpan={7}>No surgery on this day.</td></tr>}
        </tbody>
      </table>
      {!!board.occupied.length && <p>{board.occupied.length} more booked by others, whose patients are not in your care.</p>}
    </Paper>
  );
}
