import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { dateTimeIn, localParts, UPCOMING, zonedTime } from "@/modules/appointments/policy";
import { getAppointment, listAppointments } from "@/modules/appointments/service";
import { CounterForm } from "@/modules/billing/components/counter-form";
import { BillingNav } from "@/modules/billing/components/nav";
import { OpenCounterForm } from "@/modules/billing/components/open-counter";
import { counterChoices, counterPatient } from "@/modules/billing/desk";
import { myCounter } from "@/modules/billing/views";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { PatientPicker } from "@/modules/patients/components/patient-picker";
import { token } from "@/modules/queue/policy";

export const metadata: Metadata = { title: "New visit" };

export default async function CounterPage({ searchParams }: PageProps<"/billing/counter">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "visit", "create") || !permits(actor, "billing", "create")) {
    return (
      <AccessDenied title="New visit" needs="Starting a visit needs the Receptionist role.">
        <p>To take money for a visit already started, find the patient under <Link className="underline" href="/billing">Billing</Link>.</p>
      </AccessDenied>
    );
  }
  const raw = await searchParams;
  const q = (name: string) => (typeof raw[name] === "string" ? (raw[name] as string) : "");
  const booked = q("appointment") && permits(actor, "appointment", "update") ? await getAppointment(actor, q("appointment")) : null;
  const patient = await counterPatient(actor, booked?.patientId ?? q("patient"));

  if (!patient) {
    return (
      <>
        <PageHeader title="New visit" description="Find the patient, choose the doctor, take the money."><BillingNav actor={actor} /></PageHeader>
        <Card><CardContent className="flex flex-col gap-3 text-sm">
          <PatientPicker path="/billing/counter" action="New visit for" />
          <p>Not registered yet? <Link className="underline" href="/patients/new">Register the patient</Link> first.</p>
        </CardContent></Card>
      </>
    );
  }
  const choices = await counterChoices(actor, patient.id);
  const branch = booked ? choices.branches.find((b) => b.id === booked.branchId) : await shownBranch(choices.branches);
  if (!branch) return <AccessDenied title="New visit" needs="This branch is not open to you." />;
  const zone = branch.timezone;
  const today = localParts(new Date(), zone).date;
  const start = zonedTime(today, 0, zone);
  const [counter, day] = await Promise.all([
    myCounter(actor, branch.id),
    permits(actor, "appointment", "read") ? listAppointments(actor, { patientId: patient.id, from: start, to: new Date(start.getTime() + 86_400_000) }) : [],
  ]);
  const bookings = day.filter((a) => UPCOMING.includes(a.status) && a.id !== booked?.id);
  const usable = booked && UPCOMING.includes(booked.status) && localParts(booked.scheduledStart, zone).date === today ? booked : null;
  const { current } = choices;

  return (
    <>
      <PageHeader title="New visit" description={`${patient.name} · ${patient.uhid}`}><BillingNav actor={actor} /></PageHeader>
      {counter && !counter.session && (
        <Card><CardContent className="flex flex-col gap-2 text-sm"><p>Your counter is closed, so cash cannot be taken yet.</p><OpenCounterForm branchId={branch.id} /></CardContent></Card>
      )}
      <Card>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1 text-sm">
            <p><Link className="underline" href="/billing/counter">Choose another patient</Link></p>
            {booked && !usable && <p role="alert">Appointment {booked.number} cannot be checked in now: it is for another day, or was already dealt with.</p>}
            {!usable && bookings.map((a) => (
              <p key={a.id}>Booked today: <Link className="underline" href={`/billing/counter?appointment=${a.id}`}>check in {a.number}, {a.provider?.name ?? a.department.name}, {dateTimeIn(a.scheduledStart, zone)}</Link></p>
            ))}
            {current && (
              <p>Already waiting with token {token(current)} in {current.department.name}.
                {current.visit.patientAccount && <> <Link className="underline" href={`/billing/accounts/${current.visit.patientAccount.id}`}>Open the account</Link></>}</p>
            )}
          </div>
          <CounterForm
            key={usable?.id ?? patient.id} patientId={patient.id} requestKey={randomUUID()} branch={branch.id}
            choices={{ branches: choices.branches.map((b) => ({ id: b.id, name: b.name, hospital: { name: b.hospital.name } })), departments: choices.departments.map((d) => ({ id: d.id, name: d.name, branchId: d.branchId })), doctors: choices.doctors }}
            booking={usable ? { id: usable.id, departmentId: usable.departmentId, providerId: usable.providerId ?? "", text: `Appointment ${usable.number}: ${usable.provider?.name ?? "any doctor"}, ${usable.department.name}, ${dateTimeIn(usable.scheduledStart, zone)}` } : undefined}
            payers={choices.payers.filter((p) => p.hospitalId === branch.hospital.id)} coverages={choices.coverages} origins={choices.origins} referrers={choices.referrers.filter((r) => r.hospitalId === branch.hospital.id)}
          />
        </CardContent>
      </Card>
    </>
  );
}
