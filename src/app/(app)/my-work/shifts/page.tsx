import { randomUUID } from "node:crypto";
import type { Metadata } from "next";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Empty, Links, row, Section } from "@/components/shared/sections";
import { Badge } from "@/components/ui/badge";
import { requireActor } from "@/modules/access/current";
import { dateTimeIn, timeIn, WEEKDAYS, weekdayOf } from "@/modules/appointments/policy";
import { dayText } from "@/modules/consultation/policy";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/staff/actions";
import { LEAVE_LABEL } from "@/modules/staff/policy";
import { myself } from "@/modules/staff/service";

export const metadata: Metadata = { title: "My shifts and leave" };
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** For everyone with a login that HR linked to a staff record. */
export default async function MyShiftsPage() {
  await requireUser();
  const me = await myself(await requireActor());
  const back = <Links label="My Work" links={[["/my-work", "My Work"]]} />;
  if (!me) return <><PageHeader title="My shifts and leave" description="Not linked yet">{back}</PageHeader><p className="text-sm">Your login is not linked to a staff record yet. HR or your manager does this under Operations, Staff.</p></>;
  const zone = me.branch.timezone;
  return (
    <>
      <PageHeader title="My shifts and leave" description={[me.name, me.designation, me.department?.name, me.branch.name].filter(Boolean).join(" · ")}>{back}</PageHeader>
      <Section title="Today">
        {me.open ? <><p>You came at <span className="font-medium">{dateTimeIn(me.open.inAt!, zone)}</span>.</p><ActionForm action={actions.clockSelf} hidden={{ step: "out" }} submit="I am leaving" /></>
          : me.attendance ? <p>Marked{me.attendance.inAt && `: ${timeIn(me.attendance.inAt, zone)}${me.attendance.outAt ? ` to ${timeIn(me.attendance.outAt, zone)}` : ""}`}. Your manager can correct it.</p>
            : <ActionForm action={actions.clockSelf} hidden={{ step: "in" }} submit="I have arrived" />}
      </Section>
      <Section title="My shifts, next 30 days">
        {me.shifts.length ? <ul className="divide-y" aria-label="My shifts">{me.shifts.map((s) => <li key={s.id} className={`py-1.5 ${iso(s.day) === me.today ? "font-medium" : ""}`}>{WEEKDAYS[weekdayOf(iso(s.day))]}, {dayText(iso(s.day))}: {s.shift.name}, {timeIn(s.startsAt, zone)} to {timeIn(s.endsAt, zone)}</li>)}</ul> : <Empty>Nothing is planned yet.</Empty>}
      </Section>
      <Section title="Leave">
        <ul className="divide-y" aria-label="My leave">
          {me.leaveRequests.map((l) => <li key={l.id} className="flex flex-wrap items-center gap-3 py-2">{dayText(iso(l.fromDay))} to {dayText(iso(l.toDay))} · {l.type} <Badge variant={l.status === "REFUSED" ? "destructive" : "outline"}>{LEAVE_LABEL[l.status]}</Badge>{l.status === "REFUSED" && l.decisionNote}{(l.status === "REQUESTED" || (l.status === "APPROVED" && iso(l.fromDay) > me.today)) && <ActionForm action={actions.cancelLeave} hidden={{ id: l.id }} submit="Cancel" variant="outline" />}</li>)}
          {!me.leaveRequests.length && <li className="py-2 text-muted-foreground">You have not asked for leave yet.</li>}
        </ul>
        <ActionForm action={actions.askLeave} hidden={{ requestKey: randomUUID() }} submit="Ask for leave" keep="until-saved" className={row}><SelectField label="Kind" name="type">{me.leaveTypes.map((t) => <option key={t}>{t}</option>)}</SelectField><TextField label="From" name="from" type="date" required className="w-40" /><TextField label="To" name="to" type="date" required className="w-40" /><TextField label="Reason" name="reason" required maxLength={500} className="w-72 max-w-full" /></ActionForm>
      </Section>
    </>
  );
}
