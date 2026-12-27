import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { requireActor } from "@/modules/access/current";
import { addDays, isDate, localParts, weekStart, zonedTime } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";
import { BookingTable, DayCalendar, WeekCalendar } from "@/modules/theatre/components/lists";
import { mayBook, mayOpenTheatre, patientsToAssess, theatreBoard } from "@/modules/theatre/service";

export const metadata: Metadata = { title: "Operation Theatre" };

export default async function OperationTheatrePage({ searchParams }: PageProps<"/operation-theatre">) {
  await requireUser();
  const actor = await requireActor();
  if (!mayOpenTheatre(actor)) return <AccessDenied title="Operation Theatre" needs="The theatre list is open to doctors and nurses." />;
  const branch = await shownBranch(await myBranches(actor));
  if (!branch) return <AccessDenied title="Operation Theatre" needs="Your role has no branch yet." />;
  const query = await searchParams;
  const zone = branch.timezone, today = localParts(new Date(), zone).date;
  const date = typeof query.date === "string" && isDate(query.date) ? query.date : today;
  const week = query.view === "week", first = week ? weekStart(date) : date, span = week ? 7 : 1;
  const [board, assess, book] = await Promise.all([
    theatreBoard(actor, { branchId: branch.id, from: zonedTime(first, 0, zone), to: zonedTime(addDays(first, span), 0, zone) }),
    patientsToAssess(actor, branch.id), mayBook(actor, branch.id),
  ]);
  const view = week ? "&view=week" : "";
  const title = new Date(`${first}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

  return (
    <>
      <LiveRefresh topics={["theatre"]} branch={branch.id} />
      <PageHeader title="Operation Theatre" description={`${week ? "Week from " : ""}${title}${date === today && !week ? " (today)" : ""} at ${branch.name}`}>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <Link prefetch={false} className="underline" href={`/print/theatre/list?date=${date}`}>Print the day&apos;s list</Link>
          {book && <Button asChild size="sm"><Link href={`/operation-theatre/new?date=${date}`}>Book a surgery</Link></Button>}
        </div>
      </PageHeader>
      {!!assess.length && (
        <Card><CardHeader><CardTitle>Patients to assess</CardTitle></CardHeader><CardContent><BookingTable rows={assess} zone={zone} label="Patients to assess" empty="" withDate /></CardContent></Card>
      )}
      <nav aria-label="Period" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <Link className="underline" href={`/operation-theatre?date=${addDays(date, -span)}${view}`}>{week ? "Previous week" : "Previous day"}</Link>
        <Link className="underline" href={`/operation-theatre?date=${today}${view}`}>{week ? "This week" : "Today"}</Link>
        <Link className="underline" href={`/operation-theatre?date=${addDays(date, span)}${view}`}>{week ? "Next week" : "Next day"}</Link>
        <Link className={week ? "underline" : "font-semibold"} aria-current={week ? undefined : "true"} href={`/operation-theatre?date=${date}`}>Day</Link>
        <Link className={week ? "font-semibold" : "underline"} aria-current={week ? "true" : undefined} href={`/operation-theatre?date=${date}&view=week`}>Week</Link>
        <form className="flex items-center gap-2">
          {week && <input type="hidden" name="view" value="week" />}
          <Input key={date} type="date" name="date" aria-label="Date" defaultValue={date} className="w-40" /><Button type="submit" size="sm" variant="outline">Show</Button>
        </form>
      </nav>
      {!week && <Card><CardHeader><CardTitle>Surgeries</CardTitle></CardHeader><CardContent><BookingTable rows={board.bookings} zone={zone} label="Surgeries of the day" empty="No surgery you can open on this day." /></CardContent></Card>}
      <Card>
        <CardHeader><CardTitle>{week ? "Week" : "Theatres"}</CardTitle></CardHeader>
        <CardContent>{!board.theatres.length ? <p className="text-sm text-muted-foreground">No theatre is set up. An administrator adds a room to a department that has the operation theatre module.</p>
          : week ? <WeekCalendar board={board} zone={zone} monday={first} /> : <DayCalendar board={board} zone={zone} date={date} />}</CardContent>
      </Card>
    </>
  );
}
