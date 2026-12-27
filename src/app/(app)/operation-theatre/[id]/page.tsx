import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { requireActor } from "@/modules/access/current";
import { dateTimeIn, localParts, timeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { ageOn, CHILD_UNDER } from "@/modules/patients/policy";
import { getPatient } from "@/modules/patients/service";
import * as actions from "@/modules/theatre/actions";
import { laboratoryTests, papersOf, specimensOf } from "@/modules/theatre/clinical";
import { StatusBadge } from "@/modules/theatre/components/lists";
import { AnaesthesiaSheet, Assessment, Checklist, Consents, ItemsUsed, Section, Specimens, TheatreNote } from "@/modules/theatre/components/papers";
import { SideField } from "@/modules/theatre/components/booking-form";
import { ANAESTHESIA_LABEL, DOCTOR_ROLES, leaveBlockers, needsAnaesthetist, SIDE_LABEL, startBlockers, surgeryNames, TEAM_ROLES, type TeamRole } from "@/modules/theatre/policy";
import { changeChoices, getBooking, mayOpenTheatre, theatreStock } from "@/modules/theatre/service";
import { VitalsCard } from "@/modules/vitals/components/vitals-card";
import type { VitalKey } from "@/modules/vitals/policy";

export const metadata: Metadata = { title: "Surgery" };
const FIELDS: VitalKey[] = ["systolic", "diastolic", "pulse", "spo2", "temperatureC", "respiratoryRate", "etco2"];

export default async function BookingPage({ params }: PageProps<"/operation-theatre/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  if (!mayOpenTheatre(actor)) return <AccessDenied title="Surgery" needs="Surgeries are open to doctors and nurses." />;
  const [b, papers] = await Promise.all([getBooking(actor, id), papersOf(actor, id)]);
  if (!b || !papers) return <AccessDenied title="Surgery" needs="This booking does not exist, or the patient is not in your care." />;

  const running = b.status === "IN_THEATRE" || b.status === "RECOVERY", changeable = b.status === "BOOKED" || (b.status === "IN_THEATRE" && !b.finishedAt);
  const [patient, choices, stores, tests, sent] = await Promise.all([
    getPatient(actor, b.patientId), b.works.any && changeable ? changeChoices(actor, id) : null, b.works.any && running ? theatreStock(actor, id) : [],
    b.works.any && b.startedAt ? laboratoryTests() : [], specimensOf(actor, b),
  ]);
  const zone = b.branch.timezone, hidden = { id, version: b.version };
  const starts = localParts(b.scheduledStart, zone), minutes = Math.round((b.scheduledEnd.getTime() - b.scheduledStart.getTime()) / 60_000);
  const surgeries = surgeryNames(b.surgeryBookingProcedures);
  const props = { b, papers, me: actor.userId };
  const allergies = patient?.history?.allergies ?? [];
  const missing = startBlockers(papers.readiness), always = startBlockers(papers.readiness, true), leaving = leaveBlockers(papers.readiness);
  const stages = papers.readiness.stages;

  return (
    <>
      <LiveRefresh topics={["theatre"]} branch={b.branchId} />
      <PageHeader title={surgeries} description={`${b.patient ? `${b.patient.name} · ${b.patient.uhid}` : "Patient not open to your role"} · ${b.number}`}>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <StatusBadge status={b.status} />
          {b.patient && <Link className="underline" href={`/patients/${b.patientId}`}>Patient record</Link>}
          {b.admission && <Link className="underline" href={`/ipd/admissions/${b.admission.id}`}>Admission</Link>}
          <Link className="underline" href="/operation-theatre">Theatre calendar</Link>
        </div>
      </PageHeader>
      {patient?.history && <p className={`text-sm ${allergies.length ? "font-medium text-destructive" : "text-muted-foreground"}`}>{allergies.length ? `Allergies: ${allergies.map((a) => a.substance).join(", ")}` : patient.allergyStatus === "NONE_KNOWN" ? "No known allergies" : "Allergies not recorded: ask before anaesthesia"}</p>}

      <Section title="What happens next">
        {b.laterAdmission && b.works.any && <><p>The patient was admitted after this booking was made.</p><ActionForm action={actions.joinAdmission} hidden={hidden} submit={`Use admission ${b.laterAdmission.number}`} /></>}
        {b.status === "BOOKED" && (missing.length ? <div><p className="font-medium">Still needed before starting:</p><ul className="list-disc pl-5">{missing.map((m) => <li key={m}>{m}</li>)}</ul></div> : <p>Everything needed to start is done.</p>)}
        {b.status === "BOOKED" && b.works.any && !missing.length && <ActionForm action={actions.start} hidden={hidden} submit="Start: patient in theatre" />}
        {b.status === "BOOKED" && b.works.any && !!missing.length && !always.length && (
          <details><summary className="cursor-pointer underline">Emergency: start without the assessment</summary><ActionForm action={actions.start} hidden={hidden} submit="Start as an emergency" className="mt-2 flex flex-wrap items-end gap-2"><TextField label="Reason" name="emergencyReason" required maxLength={300} /></ActionForm></details>
        )}
        {b.status === "IN_THEATRE" && !b.finishedAt && (stages.includes("TIME_OUT") ? b.works.any && <ActionForm action={actions.finish} hidden={hidden} submit="Finish surgery" /> : <p>Record the safety checklist before the first cut.</p>)}
        {b.status === "IN_THEATRE" && b.finishedAt && (stages.includes("SIGN_OUT") ? b.works.any && <ActionForm action={actions.recovery} hidden={hidden} submit="Move to recovery" /> : <p>Record the safety checklist before leaving theatre.</p>)}
        {b.status === "RECOVERY" && (leaving.length ? <div><p className="font-medium">Still needed before leaving recovery:</p><ul className="list-disc pl-5">{leaving.map((m) => <li key={m}>{m}</li>)}</ul></div> : b.works.any && <ActionForm action={actions.leave} hidden={hidden} submit="Leave recovery" />)}
        {b.status === "COMPLETED" && <p>The patient has left recovery.</p>}
        {b.status === "CANCELLED" && <p>Cancelled: {b.changeReason}</p>}
        {b.status === "CANCELLED" && b.patientPackage && !b.patientPackage.cancelledAt && <p>The package {b.patientPackage.package.name} has already covered charges, so it stays on the bill until Billing decides.</p>}
        {!!b.unpriced.length && <p>No price was set for {b.unpriced.join(", ")} when the surgery finished, so it is not on the bill. Billing has to add it.</p>}
      </Section>

      <Section title="Booking">
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          <div><dt className="text-xs text-muted-foreground">Theatre and time</dt><dd>{b.theatre.name}, {dateTimeIn(b.scheduledStart, zone)} to {timeIn(b.scheduledEnd, zone)}{b.timesMoved > 0 && ` · moved ${b.timesMoved} time${b.timesMoved > 1 ? "s" : ""}`}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Anaesthesia</dt><dd>{ANAESTHESIA_LABEL[b.anaesthesia]}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Diagnosis before surgery</dt><dd className="whitespace-pre-wrap">{b.diagnosis}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Department</dt><dd>{b.department.name}{b.patientPackage && ` · package: ${b.patientPackage.package.name}`}</dd></div>
          {b.startedAt && <div><dt className="text-xs text-muted-foreground">In theatre</dt><dd>{dateTimeIn(b.startedAt, zone)}{b.finishedAt && ` to ${timeIn(b.finishedAt, zone)}`}</dd></div>}
          {b.changeReason && b.status !== "CANCELLED" && <div><dt className="text-xs text-muted-foreground">Reason for change</dt><dd className="whitespace-pre-wrap">{b.changeReason}</dd></div>}
        </dl>
        {b.isReturnToTheatre && <p>Return to theatre: this admission had a surgery before.</p>}
        {!!b.alsoBooked.length && <p>Also booked elsewhere at this time: {b.alsoBooked.join(", ")}.</p>}
        <ul aria-label="Surgeries">{b.surgeryBookingProcedures.map((p) => (
          <li key={p.id}>
            <span className="font-medium">{p.surgery.service.name}</span> · side: {p.side ? SIDE_LABEL[p.side].toLowerCase() : "not written"}
            {b.status === "BOOKED" && b.works.roles.includes("SURGEON") && (!p.side || !stages.length) && (
              <details open={!p.side}><summary className="w-fit cursor-pointer underline">{p.side ? "Correct the side" : "Write the side"}</summary>
                <ActionForm action={actions.setSide} hidden={{ ...hidden, procedureId: p.id }} submit="Save side" variant="outline" keep className="mt-2 flex flex-wrap items-end gap-2"><SideField name="side" value={p.side ?? ""} /></ActionForm></details>
            )}
          </li>
        ))}</ul>
        <ul aria-label="Team">{b.surgeryTeamMembers.map((m) => <li key={m.id}>{TEAM_ROLES[m.role as TeamRole]}: {m.user.name}</li>)}</ul>
        {choices && (
          <div className="flex flex-col gap-2">
            {b.status === "BOOKED" && (
              <details><summary className="cursor-pointer underline">Move</summary>
                <ActionForm action={actions.move} hidden={hidden} submit="Move" keep className="mt-2 flex flex-wrap items-end gap-2">
                  <SelectField label="Theatre" name="theatreId" defaultValue={b.theatreId}>{choices.theatres.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>
                  <TextField label="Date" name="date" type="date" defaultValue={starts.date} required className="w-40" /><TextField label="Start" name="time" type="time" defaultValue={timeIn(b.scheduledStart, zone)} required className="w-32" />
                  <TextField label="Length in minutes" name="minutes" type="number" min={5} max={1440} defaultValue={minutes} required className="w-32" /><TextField label="Reason" name="reason" required maxLength={300} />
                </ActionForm></details>
            )}
            <details><summary className="cursor-pointer underline">Change the team{b.works.roles.includes("SURGEON") && " or add a surgery"}</summary>
              <div className="mt-2 flex flex-col gap-3">
                {b.surgeryTeamMembers.map((m) => (
                  <ActionForm key={m.id} action={actions.setMember} hidden={{ ...hidden, memberId: m.id }} submit="Replace" variant="outline">
                    <SelectField label={`${TEAM_ROLES[m.role as TeamRole]}, in place of ${m.user.name}`} name="userId" required defaultValue=""><option value="" disabled>Choose…</option>{choices.people.filter((p) => p.id !== m.userId && (p.isDoctor || !DOCTOR_ROLES.includes(m.role as TeamRole))).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</SelectField>
                  </ActionForm>
                ))}
                <ActionForm action={actions.setMember} hidden={hidden} submit="Add to the team" variant="outline">
                  <SelectField label="Role" name="role">{Object.entries(TEAM_ROLES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectField>
                  <SelectField label="Person" name="userId" required defaultValue=""><option value="" disabled>Choose…</option>{choices.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</SelectField>
                </ActionForm>
                {b.works.roles.includes("SURGEON") && (
                  <ActionForm action={actions.addSurgery} hidden={hidden} submit="Add surgery" variant="outline">
                    <SelectField label="Further surgery" name="surgeryId" required defaultValue=""><option value="" disabled>Choose…</option>{choices.surgeries.filter((s) => !b.surgeryBookingProcedures.some((p) => p.surgeryId === s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectField>
                    <SideField name="side" />
                  </ActionForm>
                )}
              </div></details>
            {!stages.includes("TIME_OUT") && (
              <details><summary className="cursor-pointer underline">Cancel the surgery</summary><ActionForm action={actions.cancel} hidden={hidden} submit="Cancel surgery" variant="outline" className="mt-2 flex flex-wrap items-end gap-2"><TextField label="Reason for cancelling" name="reason" required maxLength={300} /></ActionForm></details>
            )}
          </div>
        )}
      </Section>

      {(needsAnaesthetist(b.anaesthesia) || papers.assessment.versions.length > 0) && <Assessment {...props} />}
      <Consents {...props} guardians={(patient?.contacts ?? []).filter((c) => c.isGuardian)} minor={!!patient?.dateOfBirth && ageOn(patient.dateOfBirth, new Date()) < CHILD_UNDER} />
      <Checklist {...props} stage="SIGN_IN" open={b.status === "BOOKED"} />
      {b.startedAt && (
        <>
          <Checklist {...props} stage="TIME_OUT" open={b.status === "IN_THEATRE"} />
          {b.anaesthesia !== "NONE" && <AnaesthesiaSheet {...props} now={timeIn(new Date(), zone)} />}
          <VitalsCard readings={papers.vitals} patientId={b.patientId} place={{ surgeryBookingId: id }} path={`/operation-theatre/${id}`} zone={zone} fields={FIELDS} mayRecord={b.works.any && running} />
          <ItemsUsed b={b} stores={stores} />
          <Specimens b={b} tests={tests} sent={sent} />
          <Checklist {...props} stage="SIGN_OUT" open={b.status === "IN_THEATRE" && stages.includes("TIME_OUT")} />
          <TheatreNote {...props} />
        </>
      )}
    </>
  );
}
