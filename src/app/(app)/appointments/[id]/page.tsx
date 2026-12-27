import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import * as actions from "@/modules/appointments/actions";
import { availableSlots } from "@/modules/appointments/availability";
import { patientText } from "@/modules/appointments/components/list";
import { AppointmentsNav } from "@/modules/appointments/components/nav";
import { SlotFields } from "@/modules/appointments/components/slot-fields";
import { dateTimeIn, isDate, localParts, STATUS_LABEL, UPCOMING } from "@/modules/appointments/policy";
import { departmentDoctors, getAppointment } from "@/modules/appointments/service";
import { requireUser } from "@/modules/identity/service";
import * as queueActions from "@/modules/queue/actions";

export const metadata: Metadata = { title: "Appointment" };

export default async function AppointmentPage({ params, searchParams }: PageProps<"/appointments/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  if (!permits(actor, "appointment", "read")) {
    return <AccessDenied title="Appointment" needs="Appointments need a role such as Receptionist, Doctor or Nurse." />;
  }
  const appointment = await getAppointment(actor, id);
  if (!appointment) {
    return <AccessDenied title="Appointment" needs="This appointment does not exist, or your role does not open it." />;
  }
  const raw = await searchParams;
  const q = (name: string) => (typeof raw[name] === "string" ? (raw[name] as string) : "");
  const zone = appointment.department.branch.timezone;
  const today = localParts(new Date(), zone).date;
  const day = localParts(appointment.scheduledStart, zone).date;
  const upcoming = UPCOMING.includes(appointment.status);
  const mayChange = permits(actor, "appointment", "update", { branchId: appointment.branchId, hospitalId: appointment.department.branch.hospitalId });
  const mayCheckIn = mayChange && permits(actor, "visit", "create") && upcoming && day === today;

  const moving = upcoming && mayChange;
  const doctors = moving ? await departmentDoctors(appointment.departmentId) : [];
  const providerId = q("providerId") || appointment.providerId || "";
  const date = isDate(q("date")) ? q("date") : "";
  const slots = moving && date && doctors.some((d) => d.id === providerId)
    ? await availableSlots(actor, { departmentId: appointment.departmentId, providerId, date, ignoreAppointmentId: appointment.id })
    : null;

  return (
    <>
      <PageHeader title={`Appointment ${appointment.number}`} description={patientText(appointment)}>
        <AppointmentsNav actor={actor} />
      </PageHeader>
      {q("booked") && <p role="status" className="text-sm font-medium">Booked. The appointment number is {appointment.number}.</p>}
      {q("moved") && <p role="status" className="text-sm font-medium">Rescheduled.</p>}

      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
          <CardDescription><Badge variant="secondary">{STATUS_LABEL[appointment.status]}</Badge></CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
            <div>When: {dateTimeIn(appointment.scheduledStart, zone)}</div>
            <div>Doctor: {appointment.provider?.name ?? "—"}</div>
            <div>Department: {appointment.department.name}</div>
            <div>Branch: {appointment.department.branch.name}</div>
            <div>Reason: {appointment.reason ?? "—"}</div>
            {appointment.cancelReason && <div>Cancelled because: {appointment.cancelReason}</div>}
            {appointment.followUpOfId && <div><Link className="underline" href={`/appointments/${appointment.followUpOfId}`}>Follows up an earlier appointment</Link></div>}
          </dl>
          <div className="flex flex-wrap gap-4">
            {appointment.patient && !appointment.recordClosed && <Link className="underline" href={`/patients/${appointment.patient.id}?tab=appointments`}>Patient record</Link>}
            {appointment.recordClosed && <span className="text-muted-foreground">The patient record opens when the patient arrives.</span>}
            {appointment.patient && permits(actor, "appointment", "create") && (
              <Link className="underline" href={`/appointments/new?patient=${appointment.patient.id}&followUp=${appointment.id}&departmentId=${appointment.departmentId}&providerId=${appointment.providerId ?? ""}`}>
                Book a follow-up
              </Link>
            )}
          </div>
          {mayCheckIn && permits(actor, "billing", "create") && (
            <p><Link className="font-medium underline" href={`/billing/counter?appointment=${id}`}>Check in at the billing counter</Link>, with the fee and the receipt in one step. Or without payment:</p>
          )}
          {mayCheckIn && (
            <ActionForm action={queueActions.checkIn} hidden={{ id }} submit="Check in: patient has arrived" />
          )}
          {appointment.status === "CHECKED_IN" && permits(actor, "visit", "read") && (
            <p>The patient has arrived. <Link className="underline" href="/appointments/queue">Open the queue</Link></p>
          )}
          {mayChange && upcoming && (
            <>
              {appointment.status === "BOOKED" && <ActionForm action={actions.confirm} hidden={{ id }} submit="Confirm with patient" variant="outline" />}
              <ActionForm action={actions.cancel} hidden={{ id }} submit="Cancel appointment" variant="outline">
                <TextField label="Reason for cancelling" name="reason" required maxLength={300} />
              </ActionForm>
              {appointment.scheduledStart <= new Date() && <ActionForm action={actions.noShow} hidden={{ id }} submit="Mark as no-show" variant="outline" />}
            </>
          )}
        </CardContent>
      </Card>

      {moving && (
        <Card>
          <CardHeader><CardTitle>Reschedule</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3">
            <form className="flex flex-wrap items-end gap-3" action={`/appointments/${id}`}>
              <SelectField label="Doctor" name="providerId" defaultValue={providerId}>
                {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </SelectField>
              <TextField label="New date" name="date" type="date" required defaultValue={date} min={today} />
              <Button type="submit" size="sm" variant="outline">Show free times</Button>
            </form>
            {slots && (
              <ActionForm keep key={`${providerId}${date}`} action={actions.reschedule} hidden={{ id, providerId, date, version: appointment.version }} submit="Move appointment">
                <SlotFields slots={slots} />
              </ActionForm>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>History</CardTitle></CardHeader>
        <CardContent>
          <ul className="divide-y text-sm" aria-label="Appointment history">
            {appointment.events.map((e) => (
              <li key={e.id} className="py-1">
                {dateTimeIn(e.occurredAt, zone)} · {e.by} ·{" "}
                {!e.fromStatus ? "Booked" : e.fromStart ? `Moved from ${dateTimeIn(e.fromStart, zone)} to ${dateTimeIn(e.toStart, zone)}` : STATUS_LABEL[e.toStatus]}
                {e.note && !e.fromStart ? ` · ${e.note}` : ""}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
