import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { addDays, dateTimeIn, localParts, timeIn } from "@/modules/appointments/policy";
import { ENCOUNTER_LABEL } from "@/modules/care/policy";
import { addAllergy, addCondition, noKnownAllergies, startConsultation } from "@/modules/consultation/actions";
import { ConsultationForm } from "@/modules/consultation/components/consultation-form";
import { CorrectForm } from "@/modules/consultation/components/correct-form";
import { EarlierVisits } from "@/modules/consultation/components/earlier-visits";
import { SignedNote } from "@/modules/consultation/components/note-view";
import { asNote, CONDITION_LABEL, CONSULTATION_LABEL, DIAGNOSIS_LABEL, FOLLOW_UP_DAYS } from "@/modules/consultation/policy";
import { openConsultation, type Consultation } from "@/modules/consultation/service";
import { requireUser } from "@/modules/identity/service";
import { AdviseAdmission } from "@/modules/inpatient/components/advise";
import { PrescriptionLines } from "@/modules/prescribing/components/lines";
import { PrescriptionForm } from "@/modules/prescribing/components/prescription-form";
import { medicineChoices } from "@/modules/prescribing/service";
import * as queue from "@/modules/queue/actions";
import { PRIORITY_LABEL, token } from "@/modules/queue/policy";
import { ReferralForm } from "@/modules/referrals/components/referral-form";
import { referralForm, sentReferrals } from "@/modules/referrals/service";
import { settingOf } from "@/modules/settings/service";
import { VitalsCard } from "@/modules/vitals/components/vitals-card";
import { OP_VITALS } from "@/modules/vitals/policy";
import { OrderForm } from "@/modules/work/components/order-form";
import { OrderList } from "@/modules/work/components/order-list";
import { orderingDoctors, visitOrders } from "@/modules/work/service";

export const metadata: Metadata = { title: "Consultation" };

const REFERRAL_LABEL = { SENT: "Waiting for an answer", ACCEPTED: "Accepted", DECLINED: "Declined" };

export default async function EncounterPage({ params }: PageProps<"/opd/encounters/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  if (!permits(actor, "encounter", "read")) {
    return <AccessDenied title="Consultation" needs="Consultations are open to clinical roles such as Doctor and Nurse." />;
  }
  const c = await openConsultation(actor, id);
  if (!c) return <AccessDenied title="Consultation" needs="This consultation does not exist, or your role does not open it." />;

  const zone = c.department.branch.timezone;
  const here = { branchId: c.branchId, departmentId: c.departmentId };
  const path = `/opd/encounters/${id}`;
  const mayDoctor = permits(actor, "encounter", "approve", here);
  // A colleague's encounter has to be taken over before it can be run.
  const theirs = !!c.providerId && !c.mine;
  const writing = c.status === "IN_PROGRESS" && c.mine && mayDoctor;
  const closed = c.status === "COMPLETED" || c.status === "CANCELLED";
  const mayUpdate = permits(actor, "encounter", "update", here);
  // Raised only from one of the person's own departments; the service checks it again.
  const mayRequest = c.status !== "CANCELLED" && actor.grants.some((g) => g.resource === "work-item" && g.action === "create" && g.departmentId === c.departmentId);
  const own = c.mine && mayDoctor && c.status !== "PLANNED" && c.status !== "CANCELLED";

  const [orders, doctors, choices, needs, referrals, sending] = await Promise.all([
    permits(actor, "work-item", "read") ? visitOrders(actor, c.visitId) : null,
    mayRequest ? orderingDoctors(actor, id) : null,
    own ? medicineChoices(c.branchId) : null,
    writing ? settingOf("clinical.completeNeeds", { branchId: c.branchId }) : [],
    c.clinical ? sentReferrals(actor, id) : [],
    writing ? referralForm(actor, id) : null,
  ]);
  const today = localParts(new Date(), zone).date;
  const draftMedicines = c.prescriptions.find((p) => p.status === "DRAFT");
  const issued = c.prescriptions.filter((p) => p.status === "ISSUED");
  const replaced = c.prescriptions.filter((p) => p.status === "REPLACED");

  const tests = (orders || mayRequest) && (
    <Card>
      <CardHeader>
        <CardTitle>Tests and services</CardTitle>
        <CardDescription>Sent at once to the department that performs them.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {mayRequest && <OrderForm encounterId={id} requestKey={randomUUID()} doctors={doctors} />}
        {orders && <OrderList rows={orders} zone={zone} />}
      </CardContent>
    </Card>
  );

  return (
    <>
      <LiveRefresh topics={["queue", "order", "result"]} branch={c.branchId} />
      <Header c={c} />

      {!closed && !writing && (
        <Card>
          <CardContent className="flex flex-col gap-3 text-sm">
            {c.status === "PLANNED" && mayDoctor && !theirs && <ActionForm action={startConsultation} hidden={{ encounterId: id }} submit="Start consultation" />}
            {theirs && <p>{c.status === "PLANNED" ? "Assigned to" : "Being seen by"} {c.provider?.name}.</p>}
            {mayDoctor && theirs && (
              <details>
                <summary className="cursor-pointer underline">Take over this patient</summary>
                <ActionForm action={queue.takeOver} hidden={{ id }} submit="Take over encounter" variant="outline" className="mt-2 flex flex-wrap items-end gap-2">
                  <TextField label="Reason for taking over" name="reason" required maxLength={300} />
                </ActionForm>
              </details>
            )}
            {c.status === "PLANNED" && mayUpdate && (
              <details>
                <summary className="cursor-pointer underline">Cancel this encounter</summary>
                <ActionForm action={queue.cancelEncounter} hidden={{ id }} submit="Cancel encounter" variant="outline" className="mt-2 flex flex-wrap items-end gap-2">
                  <TextField label="Reason for cancelling" name="reason" required maxLength={300} />
                </ActionForm>
              </details>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-4">
          {writing && (
            <ConsultationForm
              encounterId={id} zone={zone} choices={choices!} needs={needs} today={today} lastDay={addDays(today, FOLLOW_UP_DAYS)} tests={tests}
              referred={referrals.some((r) => r.status === "SENT")} savedAt={c.draft ? timeIn(c.draft.savedAt, zone) : ""}
              initial={{
                note: c.draft?.note ?? asNote(null), noteVersion: c.draft?.version ?? 0,
                medicines: draftMedicines?.lines.map((l) => l.form) ?? [], medicinesVersion: draftMedicines?.version ?? 0,
              }}
            />
          )}
          {closed && <p className="text-sm">This encounter is closed and cannot be changed.{c.status === "COMPLETED" && c.clinical && <> <Link className="font-medium underline" prefetch={false} href={`/print/encounters/${id}/prescription`}>Print prescription</Link></>}</p>}
          {!writing && c.clinical && (
            <Card>
              <CardHeader><CardTitle>Note</CardTitle></CardHeader>
              <CardContent>
                {!c.signed.length && !closed ? <p className="text-sm text-muted-foreground">The doctor has not signed a note yet.</p> : <SignedNote versions={c.signed} zone={zone} />}
                {closed && c.mine && c.signed[0]?.authorId === actor.userId && (
                  <details className="mt-3 text-sm">
                    <summary className="cursor-pointer underline">Correct this note</summary>
                    <CorrectForm key={c.signed[0].number} encounterId={id} initial={c.signed[0].note} version={c.signed[0].number} mode="correct" />
                  </details>
                )}
                {closed && c.draft && (
                  <details className="mt-3 text-sm" open>
                    <summary className="cursor-pointer underline">Your draft was never signed</summary>
                    <CorrectForm key={c.draft.version} encounterId={id} initial={c.draft.note} version={c.draft.version} mode="sign" />
                  </details>
                )}
              </CardContent>
            </Card>
          )}
          {!c.clinical && (
            <Card>
              <CardHeader><CardTitle>Diagnosis</CardTitle></CardHeader>
              <CardContent>
                <ul className="text-sm">
                  {c.diagnoses.map((d) => <li key={d.id}>{d.description}{d.icdCode && ` (${d.icdCode})`} · {DIAGNOSIS_LABEL[d.kind].toLowerCase()}</li>)}
                  {!c.diagnoses.length && <li className="text-muted-foreground">None recorded yet.</li>}
                </ul>
              </CardContent>
            </Card>
          )}
          {!writing && c.clinical && (!!issued.length || (closed && own)) && (
            <Card>
              <CardHeader><CardTitle>Prescription</CardTitle></CardHeader>
              <CardContent className="flex flex-col gap-3 text-sm">
                {issued.map((p) => (
                  <div key={p.id}>
                    <p className="text-muted-foreground">{p.number} · {p.doctor.name} · {dateTimeIn(p.issuedAt!, zone)}{p.replaces && ` · in place of ${p.replaces.number}: ${p.reason}`}</p>
                    <PrescriptionLines lines={p.lines} path={path} mayStop={permits(actor, "order", "update", here)} />
                    {own && choices && (
                      <details>
                        <summary className="cursor-pointer underline">Correct this prescription</summary>
                        <div className="mt-2"><PrescriptionForm key={p.id} place={{ encounterId: id }} path={path} choices={choices} initial={p.lines.filter((l) => !l.stoppedAt).map((l) => l.form)} replaces={p.id} /></div>
                      </details>
                    )}
                  </div>
                ))}
                {!issued.length && own && choices && (
                  <details open={!!draftMedicines}>
                    <summary className="cursor-pointer underline">{draftMedicines ? "These medicines were never issued" : "Write a prescription"}</summary>
                    <div className="mt-2"><PrescriptionForm place={{ encounterId: id }} path={path} choices={choices} initial={draftMedicines?.lines.map((l) => l.form)} version={draftMedicines?.version} /></div>
                  </details>
                )}
                {!!replaced.length && (
                  <details>
                    <summary className="cursor-pointer text-muted-foreground underline">Replaced prescriptions ({replaced.length})</summary>
                    {replaced.map((p) => <div key={p.id} className="mt-2 border-l pl-3"><p className="text-muted-foreground">{p.number} · replaced</p><PrescriptionLines lines={p.lines} path={path} /></div>)}
                  </details>
                )}
              </CardContent>
            </Card>
          )}
          {!writing && tests}
          {(sending || !!referrals.length) && (
            <Card>
              <CardHeader><CardTitle>Referrals</CardTitle></CardHeader>
              <CardContent className="flex flex-col gap-2 text-sm">
                <ul className="divide-y" aria-label="Referrals">
                  {referrals.map((r) => (
                    <li key={r.id} className="py-1">
                      <Badge variant={r.status === "DECLINED" ? "destructive" : "secondary"}>{REFERRAL_LABEL[r.status]}</Badge> {r.toDepartment.name}{r.toDoctor && `, ${r.toDoctor.name}`}: {r.reason}
                      {r.answerNote && <span className="block text-muted-foreground">Answer: {r.answerNote}</span>}
                    </li>
                  ))}
                </ul>
                {sending && (
                  <details>
                    <summary className="cursor-pointer underline">Refer to another department or doctor</summary>
                    <ReferralForm key={referrals.length} encounterId={id} requestKey={randomUUID()} form={sending} zone={zone} />
                  </details>
                )}
              </CardContent>
            </Card>
          )}
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground underline">Status history</summary>
            <ul className="mt-1 divide-y" aria-label="Status history">
              {c.events.map((e) => <li key={e.id} className="py-1">{dateTimeIn(e.occurredAt, zone)} · {e.by} · {e.note && e.fromStatus === e.toStatus ? e.note : [ENCOUNTER_LABEL[e.toStatus], e.note].filter(Boolean).join(": ")}</li>)}
            </ul>
          </details>
        </div>

        {c.clinical && (
          <aside className="flex min-w-0 flex-col gap-4" aria-label="About the patient">
            <History c={c} mayAdd={permits(actor, "clinical-history", "create")} />
            {c.status === "IN_PROGRESS" && permits(actor, "blood", "create") && <p className="text-sm"><Link className="underline" href={`/laboratory/blood/new?encounter=${id}`}>Ask for blood</Link></p>}
            {c.status !== "PLANNED" && <AdviseAdmission actor={actor} encounterId={id} />}
            <VitalsCard readings={c.vitals} patientId={c.patientId} place={{ encounterId: id }} path={path} zone={zone} fields={OP_VITALS} mayRecord={!closed && mayUpdate} />
            <Card>
              <CardHeader><CardTitle>Earlier visits</CardTitle></CardHeader>
              <CardContent><EarlierVisits rows={c.earlier} /></CardContent>
            </Card>
          </aside>
        )}
      </div>
    </>
  );
}

const allergyWords = (history: Consultation["history"]) => !history ? null
  : history.allergies.length ? `Allergic to ${history.allergies.map((a) => a.substance).join(", ")}`
    : history.status === "NONE_KNOWN" ? "No known allergies" : "Allergies not asked yet";

/** Stays in sight while the doctor works. */
function Header({ c }: { c: Consultation }) {
  const allergies = allergyWords(c.history);
  return (
    <div className="z-[5] -mx-1 flex flex-col gap-1 rounded-lg border bg-background px-3 py-2 sm:sticky sm:top-15">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="text-lg font-semibold">{c.patient.name}</h1>
        <span className="text-sm">{c.patient.age} · {c.patient.sex} · {c.patient.uhid}</span>
        {allergies && <Badge variant={c.history!.allergies.length ? "destructive" : "outline"} className="h-auto whitespace-normal text-sm">{allergies}</Badge>}
        <Badge variant="secondary">{ENCOUNTER_LABEL[c.status]}</Badge>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
        {c.queueEntry && <span>Token {token(c.queueEntry)}{c.queueEntry.priority !== "ROUTINE" && ` · ${PRIORITY_LABEL[c.queueEntry.priority]}`}</span>}
        <span>{c.department.name}{c.provider && ` · ${c.provider.name}`}</span>
        {c.consultationKind && <span>{CONSULTATION_LABEL[c.consultationKind]}</span>}
        {c.payer && <span>{c.payer}</span>}
        {c.visit.reason && <span>Came for: {c.visit.reason}</span>}
        <span className="flex flex-wrap gap-x-3 sm:ml-auto">
          <Link className="underline" href={`/patients/${c.patientId}`}>Patient record</Link>
          <Link className="underline" href={`/opd/visits/${c.visitId}`}>Visit {c.visit.visitNumber}</Link>
          <Link className="underline" href="/opd">Today&apos;s patients</Link>
        </span>
      </div>
    </div>
  );
}

function History({ c, mayAdd }: { c: Consultation; mayAdd: boolean }) {
  const hidden = { encounterId: c.id, patientId: c.patientId };
  const { allergies, conditions, status } = c.history ?? { allergies: [], conditions: [], status: "NOT_ASKED" };
  return (
    <Card>
      <CardHeader><CardTitle>Allergies and history</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <ul className="divide-y" aria-label="Allergies">
          {allergies.map((a) => (
            <li key={a.id} className="py-1">
              <span className="font-medium">{a.substance}</span>{a.reaction && `: ${a.reaction}`}{a.severity && ` (${a.severity.toLowerCase()})`}
              <span className="block text-xs text-muted-foreground">{a.recordedBy.name}{!a.genericName && " · not linked to a medicine, so prescribing may not warn"}</span>
            </li>
          ))}
          {!allergies.length && <li className="py-1">{allergyWords(c.history)}</li>}
        </ul>
        {!!conditions.length && (
          <ul className="divide-y" aria-label="History">
            {conditions.map((h) => <li key={h.id} className="py-1">{CONDITION_LABEL[h.kind]}: {h.description}<span className="block text-xs text-muted-foreground">{h.recordedBy.name}</span></li>)}
          </ul>
        )}
        {mayAdd && (
          <>
            {status === "NOT_ASKED" && <ActionForm action={noKnownAllergies} hidden={hidden} submit="No known allergies" variant="outline" />}
            <details>
              <summary className="cursor-pointer underline">Add an allergy</summary>
              <ActionForm action={addAllergy} hidden={hidden} submit="Record allergy" className="mt-2 flex flex-wrap items-end gap-2">
                <TextField label="Allergic to" name="substance" required maxLength={120} />
                <TextField label="Reaction" name="reaction" maxLength={200} />
                <SelectField label="Severity" name="severity">
                  <option value="">Not known</option><option value="MILD">Mild</option><option value="MODERATE">Moderate</option><option value="SEVERE">Severe</option>
                </SelectField>
              </ActionForm>
            </details>
            <details>
              <summary className="cursor-pointer underline">Add history</summary>
              <ActionForm action={addCondition} hidden={hidden} submit="Record history" className="mt-2 flex flex-wrap items-end gap-2">
                <SelectField label="Kind of history" name="kind">{Object.entries(CONDITION_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</SelectField>
                <TextField label="What" name="description" required maxLength={300} />
              </ActionForm>
            </details>
          </>
        )}
      </CardContent>
    </Card>
  );
}
