import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import * as actions from "@/modules/appointments/actions";
import { branchRota, configurableBranches } from "@/modules/appointments/availability";
import { AppointmentsNav } from "@/modules/appointments/components/nav";
import { PlaceFields } from "@/modules/appointments/components/place-fields";
import { clock, dateTimeIn, WEEKDAYS } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";

export const metadata: Metadata = { title: "Doctor availability" };

export default async function AvailabilityPage({ searchParams }: PageProps<"/appointments/availability">) {
  await requireUser();
  const actor = await requireActor();
  const branches = await configurableBranches(actor);
  if (!branches.length) {
    return <AccessDenied title="Doctor availability" needs="Consultation times are set by a Hospital Admin or the Super Admin." />;
  }
  const { branch: asked } = await searchParams;
  const branch = (await shownBranch(branches, typeof asked === "string" ? asked : undefined))!;
  const rota = await branchRota(actor, branch.id);
  const choices = { branches: [branch], departments: rota.departments, doctors: rota.doctors };
  const doctors = [...new Map(rota.doctors.map((d) => [d.id, d.name])).entries()];
  const rule = (departmentId: string) => rota.settings.find((s) => s.departmentId === departmentId);

  return (
    <>
      <PageHeader title="Doctor availability" description={`${branch.hospital.name} · ${branch.name}`}>
        <AppointmentsNav actor={actor} />
      </PageHeader>
      <nav aria-label="Branches" className="flex flex-wrap gap-3 text-sm">
        {branches.map((b) => <Link key={b.id} className={b.id === branch.id ? "font-semibold" : "underline"} href={`/appointments/availability?branch=${b.id}`}>{b.hospital.name} · {b.name}</Link>)}
      </nav>
      {!doctors.length && (
        <p className="text-sm">No doctor yet. Give an account the Doctor role for a department in <Link className="underline" href="/administration/users">Administration</Link>, and have it approved.</p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Weekly consultation times</CardTitle>
          <CardDescription>Appointments are offered only inside these times.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <ul className="divide-y" aria-label="Weekly consultation times">
            {rota.schedules.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span>
                  {s.user.name} · {s.department.name} · {WEEKDAYS[s.weekday]} {clock(s.startMinute)}–{clock(s.endMinute)}
                  {s.breakStartMinute !== null && s.breakEndMinute !== null ? ` · break ${clock(s.breakStartMinute)}–${clock(s.breakEndMinute)}` : ""} · {s.slotMinutes} min
                </span>
                <ActionForm action={actions.removeSession} hidden={{ id: s.id }} submit="Remove" variant="outline" />
              </li>
            ))}
            {!rota.schedules.length && <li className="py-1 text-muted-foreground">None set.</li>}
          </ul>
          <ActionForm keep action={actions.addSession} submit="Add consultation time">
            <PlaceFields choices={choices} branch={branch.id} fixedBranch />
            <fieldset className="flex basis-full flex-wrap gap-3">
              <legend className="mb-1 font-medium">Working days</legend>
              {WEEKDAYS.map((name, day) => <label key={name} className="flex items-center gap-1"><input type="checkbox" name="weekday" value={day} /> {name}</label>)}
            </fieldset>
            <TextField label="Starts" name="start" type="time" required />
            <TextField label="Ends" name="end" type="time" required />
            <TextField label="Break from" name="breakStart" type="time" />
            <TextField label="Break to" name="breakEnd" type="time" />
            <TextField label="Appointment length (minutes)" name="slotMinutes" type="number" required defaultValue={15} min={5} max={240} />
          </ActionForm>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Leave and unavailable periods</CardTitle>
          <CardDescription>Applies in every branch. Appointments already booked are not moved automatically.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <ul className="divide-y" aria-label="Leave">
            {rota.leave.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span>{l.user.name} · {dateTimeIn(l.startsAt, branch.timezone)} to {dateTimeIn(l.endsAt, branch.timezone)}</span>
                <ActionForm action={actions.cancelLeave} hidden={{ branchId: branch.id, id: l.id }} submit="Cancel absence" variant="outline" />
              </li>
            ))}
            {!rota.leave.length && <li className="py-1 text-muted-foreground">None coming up.</li>}
          </ul>
          <ActionForm keep action={actions.addLeave} hidden={{ branchId: branch.id }} submit="Record absence">
            <SelectField label="Doctor on leave" name="providerId" required defaultValue="">
              <option value="">Choose doctor</option>
              {doctors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </SelectField>
            <TextField label="First day" name="fromDate" type="date" required />
            <TextField label="From time (optional)" name="fromTime" type="time" />
            <TextField label="Last day" name="toDate" type="date" required />
            <TextField label="To time (optional)" name="toTime" type="time" />
          </ActionForm>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Token numbering</CardTitle>
          <CardDescription>Each department numbers its own tokens, restarting every day.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <ul className="divide-y" aria-label="Token rules">
            {rota.departments.map((d) => (
              <li key={d.id} className="py-2">
                <p className="font-medium">{d.name}{rule(d.id) ? "" : " · default numbering"}</p>
                <ActionForm action={actions.saveTokenRule} hidden={{ departmentId: d.id }} submit="Save rule" variant="outline">
                  <TextField label={`Prefix for ${d.name}`} name="prefix" required maxLength={6} defaultValue={rule(d.id)?.tokenPrefix ?? ""} />
                  <TextField label={`First number for ${d.name}`} name="startNumber" type="number" required min={1} defaultValue={rule(d.id)?.startNumber ?? 1} />
                </ActionForm>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
