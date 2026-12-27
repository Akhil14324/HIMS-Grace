import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { bookingChoices } from "@/modules/appointments/availability";
import { AppointmentTable, patientText } from "@/modules/appointments/components/list";
import { AppointmentsNav } from "@/modules/appointments/components/nav";
import { PlaceFields } from "@/modules/appointments/components/place-fields";
import { addDays, isDate, localParts, STATUS_LABEL, timeIn, WEEKDAYS, weekdayOf, weekStart, zonedTime } from "@/modules/appointments/policy";
import { followUpsToBook, listAppointments } from "@/modules/appointments/service";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { PatientPicker } from "@/modules/patients/components/patient-picker";
import { patientLabels } from "@/modules/patients/service";

export const metadata: Metadata = { title: "Appointments" };

const VIEWS = [["day", "Day"], ["week", "Week"], ["table", "Table"]] as const;

export default async function AppointmentsPage({ searchParams }: PageProps<"/appointments">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "appointment", "read")) {
    return (
      <>
        <AccessDenied title="Appointments" needs="Appointments need a role such as Receptionist, Doctor or Nurse." />
        <AppointmentsNav actor={actor} />
      </>
    );
  }
  const raw = await searchParams;
  const q = (name: string) => (typeof raw[name] === "string" ? (raw[name] as string) : "");
  const choices = await bookingChoices(actor);
  const branch = await shownBranch(choices.branches, q("branch"));
  const timeZone = branch?.timezone ?? "Asia/Kolkata";
  const view = VIEWS.find(([v]) => v === q("view"))?.[0] ?? "day";
  const date = isDate(q("date")) ? q("date") : localParts(new Date(), timeZone).date;
  const patientId = q("patient");
  const patient = patientId ? (await patientLabels(actor, [patientId])).get(patientId) : undefined;

  const first = view === "week" ? weekStart(date) : date;
  const days = view === "week" ? 7 : view === "day" ? 1 : 31;
  const rows = branch ? await listAppointments(actor, {
    branchId: branch.id, departmentId: q("departmentId"), providerId: q("providerId"), status: q("status"),
    patientId: patient?.id,
    // A chosen patient's history is shown whole; otherwise the table starts at the chosen date.
    ...(patient ? { newestFirst: true } : { from: zonedTime(first, 0, timeZone), to: zonedTime(addDays(first, days), 0, timeZone) }),
  }) : [];

  const followUps = branch && permits(actor, "appointment", "create", { branchId: branch.id }) ? await followUpsToBook(actor, branch.id, timeZone) : [];

  const kept = Object.fromEntries(["branch", "departmentId", "providerId", "status"].map((n) => [n, q(n)]).filter(([, v]) => v));
  const href = (over: Record<string, string>) => `/appointments?${new URLSearchParams({ ...kept, view, date, ...over })}`;
  // Previous and Next move by the whole period on screen.
  const step = days;
  const today = localParts(new Date(), timeZone).date;
  const long = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const shown = view === "day" ? `${WEEKDAYS[weekdayOf(date)]}, ${long(date)}` : `${long(first)} to ${long(addDays(first, days - 1))}`;

  return (
    <>
      <PageHeader title="Appointments" description={branch ? `${branch.hospital.name} · ${branch.name}` : "No branch"}>
        <AppointmentsNav actor={actor} />
      </PageHeader>

      <Card>
        <CardContent className="flex flex-col gap-3">
          <form className="flex flex-wrap items-end gap-3" action="/appointments">
            <input type="hidden" name="view" value={view} />
            <PlaceFields key={`${branch?.id}${q("departmentId")}${q("providerId")}`} choices={choices} branch={branch?.id} department={q("departmentId")} doctor={q("providerId")} any />
            <SelectField label="Status" name="status" defaultValue={q("status")}>
              <option value="">Any status</option>
              {Object.entries(STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </SelectField>
            <TextField label="Date" name="date" type="date" defaultValue={date} />
            <Button type="submit" size="sm" variant="outline">Show</Button>
          </form>
          {patient ? (
            <p className="text-sm">
              Appointment history of <span className="font-medium">{patient.name} · {patient.uhid}</span>.{" "}
              <Link className="underline" href={href({})}>Show all patients</Link>
            </p>
          ) : (
            permits(actor, "patient", "read") && <PatientPicker path="/appointments" params={{ ...kept, view: "table" }} action="History of" />
          )}
        </CardContent>
      </Card>

      {!!followUps.length && (
        <details className="rounded-lg border p-3 text-sm">
          <summary className="cursor-pointer font-medium">Follow-ups to book ({followUps.length})</summary>
          <ul className="mt-2 divide-y" aria-label="Follow-ups to book">
            {followUps.map((f) => f.patient && (
              <li key={f.encounterId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1">
                <span className="font-medium">{long(f.day)}</span>{f.late && <Badge variant="destructive">Date passed</Badge>}
                <span>{f.patient.name} · {f.patient.uhid}</span><span className="text-muted-foreground">{f.doctor}, {f.department}</span>
                <Link className="underline sm:ml-auto" href={`/appointments/new?${new URLSearchParams({
                  patient: f.patientId, branch: branch!.id, departmentId: f.departmentId, providerId: f.doctorId, date: f.late ? f.today : f.day, ...(f.appointmentId ? { followUp: f.appointmentId } : {}),
                })}`}>Book for {f.patient.uhid}</Link>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="flex flex-wrap items-center gap-4 text-sm">
        <nav aria-label="Calendar view" className="flex gap-3">
          {VIEWS.map(([value, label]) => (
            <Link key={value} href={href({ view: value })} aria-current={view === value ? "page" : undefined} className={view === value ? "font-semibold" : "underline"}>{label}</Link>
          ))}
        </nav>
        {!patient && (
          <>
            <Link className="underline" href={href({ date: addDays(date, -step) })}>Previous</Link>
            <Link className="underline" href={href({ date: today })}>Today</Link>
            <Link className="underline" href={href({ date: addDays(date, step) })}>Next</Link>
            <h2 id="shown-period" aria-live="polite" className="text-base font-semibold">
              {shown}
              {today >= first && today <= addDays(first, days - 1) && <span className="ml-2 text-sm font-normal text-muted-foreground">{view === "day" ? "today" : "includes today"}</span>}
            </h2>
          </>
        )}
      </div>

      {view === "week" && !patient ? (
        <div className="grid gap-2 md:grid-cols-7">
          {Array.from({ length: 7 }, (_, i) => addDays(first, i)).map((day) => (
            <section key={day} aria-label={`${WEEKDAYS[weekdayOf(day)]} ${day}`} className="rounded-lg border p-2 text-sm">
              <h2 className="font-medium">
                <Link className="underline" href={href({ view: "day", date: day })}>{WEEKDAYS[weekdayOf(day)].slice(0, 3)} {day.slice(8)}</Link>
              </h2>
              <ul className="mt-1 flex flex-col gap-1">
                {rows.filter((a) => localParts(a.scheduledStart, timeZone).date === day).map((a) => (
                  <li key={a.id}>
                    <Link className="block rounded-md border px-2 py-1 hover:bg-muted" href={`/appointments/${a.id}`}>
                      <span className="font-medium">{timeIn(a.scheduledStart, timeZone)}</span> {a.provider?.name}
                      <span className="block text-muted-foreground">{patientText(a)}</span>
                      <span className="block text-muted-foreground">{STATUS_LABEL[a.status]}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <AppointmentTable rows={rows} withDate={view !== "day" || !!patient} />
      )}
    </>
  );
}
