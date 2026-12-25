import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import * as actions from "@/modules/appointments/actions";
import { availableSlots, bookingChoices } from "@/modules/appointments/availability";
import { AppointmentsNav } from "@/modules/appointments/components/nav";
import { PlaceFields } from "@/modules/appointments/components/place-fields";
import { SlotFields } from "@/modules/appointments/components/slot-fields";
import { addDays, BOOKING_DAYS_AHEAD, isDate, localParts } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { PatientPicker } from "@/modules/patients/components/patient-picker";
import { patientLabels } from "@/modules/patients/service";

export const metadata: Metadata = { title: "Book appointment" };

export default async function BookPage({ searchParams }: PageProps<"/appointments/new">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "appointment", "create")) {
    return <AccessDenied title="Book appointment" needs="Only Reception books appointments." />;
  }
  const raw = await searchParams;
  const q = (name: string) => (typeof raw[name] === "string" ? (raw[name] as string) : "");
  const patient = q("patient") ? (await patientLabels(actor, [q("patient")])).get(q("patient")) : undefined;
  const followUp = q("followUp");

  if (!patient) {
    return (
      <>
        <PageHeader title="Book appointment" description="Choose the patient first."><AppointmentsNav actor={actor} /></PageHeader>
        <Card>
          <CardContent className="flex flex-col gap-3 text-sm">
            <PatientPicker path="/appointments/new" action="Book for" />
            <p>Not registered yet? <Link className="underline" href="/patients/register">Register the patient</Link> first.</p>
          </CardContent>
        </Card>
      </>
    );
  }

  const choices = await bookingChoices(actor);
  const branch = await shownBranch(choices.branches, q("branch"));
  const timeZone = branch?.timezone ?? "Asia/Kolkata";
  const today = localParts(new Date(), timeZone).date;
  const date = isDate(q("date")) ? q("date") : today;
  const departmentId = q("departmentId");
  const providerId = q("providerId");
  const chosen = choices.doctors.some((d) => d.id === providerId && d.departmentId === departmentId)
    && choices.departments.some((d) => d.id === departmentId && d.branchId === branch?.id);
  const slots = chosen ? await availableSlots(actor, { departmentId, providerId, date }) : null;

  return (
    <>
      <PageHeader title="Book appointment" description={`${patient.name} · ${patient.uhid}${followUp ? " · follow-up" : ""}`}>
        <AppointmentsNav actor={actor} />
      </PageHeader>
      <p className="text-sm"><Link className="underline" href="/appointments/new">Choose another patient</Link></p>

      <Card>
        <CardHeader><CardTitle>1. Who and when</CardTitle></CardHeader>
        <CardContent>
          <form className="flex flex-wrap items-end gap-3" action="/appointments/new">
            <input type="hidden" name="patient" value={patient.id} />
            {followUp && <input type="hidden" name="followUp" value={followUp} />}
            <PlaceFields key={`${branch?.id}${departmentId}${providerId}`} choices={choices} branch={branch?.id} department={departmentId} doctor={providerId} />
            <TextField label="Date" name="date" type="date" required defaultValue={date} min={today} max={addDays(today, BOOKING_DAYS_AHEAD)} />
            <Button type="submit" size="sm" variant="outline">Show free times</Button>
          </form>
        </CardContent>
      </Card>

      {slots && (
        <Card>
          <CardHeader><CardTitle>2. Time and reason</CardTitle></CardHeader>
          <CardContent>
            <ActionForm
              key={`${providerId}${date}`}
              keep
              action={actions.book}
              submit="Book appointment"
              hidden={{ patientId: patient.id, departmentId, providerId, date, followUpOfId: followUp, requestKey: randomUUID() }}
            >
              <SlotFields slots={slots} />
              <TextField label="Reason for the appointment" name="reason" required maxLength={300} className="w-96 max-w-full" />
            </ActionForm>
          </CardContent>
        </Card>
      )}
    </>
  );
}
