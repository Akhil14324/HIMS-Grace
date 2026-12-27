/** One patient on the ward: orders, vital signs, notes, fluids, assessments, handover and incidents. */
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Actor } from "@/modules/access/service";
import { clock, dateTimeIn, localParts, timeIn } from "@/modules/appointments/policy";
import { VitalsCard } from "@/modules/vitals/components/vitals-card";
import type { VitalKey } from "@/modules/vitals/policy";
import { vitalsOf } from "@/modules/vitals/service";

import * as actions from "../actions";
import { DOCUMENTS, FLUIDS_IN, FLUIDS_OUT, NOTES, ORDER_LABEL } from "../policy";
import { clinicalAdmission, documentsOf, fluidsOf, handoversOf, notesOf, ordersOf } from "../service";
import { DocumentForm } from "./document-form";
import { AreaField, IncidentForm, More } from "./parts";

const WARD_VITALS: VitalKey[] = ["systolic", "diastolic", "pulse", "spo2", "temperatureC", "respiratoryRate", "painScore"];

export async function NursingTab({ actor, admissionId }: { actor: Actor; admissionId: string }) {
  const a = await clinicalAdmission(actor, admissionId);
  const [paper, { orders, doctors }, notes, fluids, handovers, readings] = await Promise.all([
    documentsOf(actor, admissionId), ordersOf(actor, admissionId), notesOf(actor, admissionId), fluidsOf(actor, admissionId), handoversOf(actor, admissionId),
    vitalsOf(actor, { admissionId, take: 12 }),
  ]);
  const zone = a.branch.timezone;
  const { write, doctor } = paper.may;
  const here = { admissionId };
  const running = orders.filter((o) => !o.stoppedAt), stopped = orders.filter((o) => o.stoppedAt);
  const waiting = handovers.find((x) => !x.takenById);
  const { date, minute } = localParts(new Date(), zone);
  const noteType = doctor ? "PROGRESS_NOTE" : "NURSING_NOTE";
  const words = (v: { content: unknown }) => (v.content as { text?: string }).text ?? "";
  return (
    <>
      {paper.assessment.late && (
        <p role="note" className="rounded-md border border-destructive p-3 text-sm">
          {paper.assessment.done ? "The first medical assessment was signed later" : "The first medical assessment is not signed, and it is later"} than the {paper.assessment.hours} hours this hospital allows.
        </p>
      )}
      {waiting && (
        <div className="flex flex-col gap-2 rounded-md border p-3 text-sm">
          <p className="font-medium">Handover from {waiting.givenBy.name}, {dateTimeIn(waiting.createdAt, zone)}</p>
          <Sbar row={waiting} />
          {write && waiting.givenById !== actor.userId && <ActionForm action={actions.takeHandover} hidden={{ id: waiting.id }} submit="I have taken over" />}
        </div>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Doctor&apos;s orders</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {running.length ? (
              <ul className="divide-y" aria-label="Orders in force">
                {running.map((o) => (
                  <li key={o.id} className="py-2">
                    <Badge variant="secondary">{ORDER_LABEL[o.kind]}</Badge> <span className="font-medium">{o.description}</span>
                    <p className="text-muted-foreground">{o.orderedBy.name}, {dateTimeIn(o.createdAt, zone)}{o.enteredBy && ` · told to ${o.enteredBy}`}</p>
                    {write && <More label="Stop"><ActionForm action={actions.stopOrder} hidden={{ id: o.id }} submit="Stop order" variant="outline"><TextField label="Reason for stopping" name="reason" required maxLength={300} /></ActionForm></More>}
                  </li>
                ))}
              </ul>
            ) : <p className="text-muted-foreground">No orders for diet, care or monitoring.</p>}
            {write && !doctor && <ActionForm action={actions.markOrdersSeen} hidden={here} submit="I have read the orders" variant="outline" />}
            {write && (
              <More label={doctor ? "Give an order" : "Enter an order a doctor told you"}>
                <ActionForm action={actions.addOrder} hidden={here} submit="Save order">
                  <SelectField label="Kind" name="kind" className="h-9 rounded-md border border-input bg-background px-2 text-sm font-normal">{Object.entries(ORDER_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
                  <TextField label="Order" name="description" required maxLength={500} className="w-72 max-w-full" />
                  {doctors && <SelectField label="Doctor who said it" name="orderedById" required defaultValue=""><option value="" disabled>Choose…</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</SelectField>}
                </ActionForm>
              </More>
            )}
            {!!stopped.length && <More label={`Stopped (${stopped.length})`}><ul className="divide-y">{stopped.map((o) => <li key={o.id} className="py-1">{ORDER_LABEL[o.kind]}: {o.description}. Stopped {dateTimeIn(o.stoppedAt!, zone)} by {o.stoppedBy}: {o.stopReason}</li>)}</ul></More>}
          </CardContent>
        </Card>
        <VitalsCard readings={readings} patientId={a.patientId} place={here} path={`/ipd/admissions/${admissionId}`} zone={zone} fields={WARD_VITALS} mayRecord={write} />
        <Card>
          <CardHeader><CardTitle>Notes</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {write && (
              <ActionForm key={notes[0]?.id} action={actions.addNote} hidden={{ ...here, type: noteType }} submit="Sign and save" keep>
                <AreaField label={NOTES[noteType]} name="text" required />
              </ActionForm>
            )}
            {notes.length ? (
              <ul className="divide-y" aria-label="Notes">
                {notes.map((note) => {
                  const [now, ...before] = note.clinicalRecordVersions;
                  return now && (
                    <li key={note.id} className="py-2">
                      <p className="text-muted-foreground">{NOTES[note.type as keyof typeof NOTES]} · {now.author.name} · {dateTimeIn(note.createdAt, zone)}{!!before.length && " · corrected"}</p>
                      <p className="whitespace-pre-wrap">{words(now)}</p>
                      {!!before.length && <More label="Before the correction">{[now, ...before].map((v, i, all) => all[i + 1] && <p key={v.id}><span className="line-through">{words(all[i + 1])}</span> <span className="text-muted-foreground">Reason: {v.reason}</span></p>)}</More>}
                      {write && note.createdById === actor.userId && (
                        <More label="Correct"><ActionForm key={now.id} action={actions.amendNote} hidden={{ id: note.id }} submit="Save correction" variant="outline" keep><AreaField label="Note" name="text" defaultValue={words(now)} required /><TextField label="Reason for the correction" name="reason" required maxLength={300} /></ActionForm></More>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : <p className="text-muted-foreground">No notes yet.</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Fluids in and out</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {fluids.totals.length ? (
              <table className="w-full max-w-md text-right"><caption className="sr-only">Daily totals in millilitres</caption>
                <thead className="text-muted-foreground"><tr><th className="text-left font-normal">Day</th><th className="font-normal">In, ml</th><th className="font-normal">Out, ml</th><th className="font-normal">Balance</th></tr></thead>
                <tbody>{fluids.totals.map((t) => <tr key={t.day} className="border-t"><td className="py-1 text-left">{t.day === date ? "Today" : t.day}</td><td>{t.in}</td><td>{t.out}</td><td className="font-medium">{t.balance > 0 ? "+" : ""}{t.balance}</td></tr>)}</tbody>
              </table>
            ) : <p className="text-muted-foreground">Nothing recorded in the last seven days.</p>}
            {write && (
              <ActionForm action={actions.addFluid} hidden={here} submit="Add">
                <SelectField label="What" name="kind"><optgroup label="In">{FLUIDS_IN.map((k) => <option key={k} value={`in:${k}`}>{k}</option>)}</optgroup><optgroup label="Out">{FLUIDS_OUT.map((k) => <option key={k} value={`out:${k}`}>{k}</option>)}</optgroup></SelectField>
                <TextField label="Amount, ml" name="amountMl" inputMode="numeric" required maxLength={4} className="w-24" />
              </ActionForm>
            )}
            {!!fluids.today.length && (
              <More label={`Today's entries (${fluids.today.length})`}><ul className="divide-y">{fluids.today.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center gap-2 py-1"><span className={e.takenBack ? "line-through" : ""}>{timeIn(e.occurredAt, zone)} · {e.isIntake ? "In" : "Out"} · {e.kind} · {e.amountMl} ml</span>
                  {e.takenBack ? "Taken back" : write && <ActionForm action={actions.takeBackFluid} hidden={{ id: e.id }} submit="Entered in error" variant="outline" />}</li>
              ))}</ul></More>
            )}
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader><CardTitle>Assessments and care plan</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4 text-sm">
          <p>Allergies on record: <span className="font-medium">{paper.allergies}</span></p>
          {paper.documents.map((d) => {
            const { title, fields } = DOCUMENTS[d.type];
            const content = (d.signed?.content ?? {}) as Record<string, string>;
            const mayWrite = write && (d.type !== "MEDICAL_ASSESSMENT" || doctor);
            return (
              <section key={d.type} aria-label={title} className="flex flex-col gap-2 border-t pt-3">
                <div className="flex flex-wrap items-center gap-2"><h3 className="font-medium">{title}</h3>
                  <Badge variant={d.signed ? "secondary" : "outline"}>{d.signed ? "Signed" : d.draft ? "Draft" : "Not written"}</Badge>
                  {d.signed && <span className="text-muted-foreground">{d.signed.signedBy?.name}, {dateTimeIn(d.signed.signedAt!, zone)}{d.signed.number > 1 && ` · corrected: ${d.signed.reason}`}</span>}
                  {d.draft && <span className="text-muted-foreground">{d.signed ? "A correction is" : "Being"} written by {d.draft.author.name}</span>}
                </div>
                {d.signed && <More label="Read"><dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">{fields.filter((f) => content[f.name]).map((f) => <div key={f.name}><dt className="text-muted-foreground">{f.label}</dt><dd className="whitespace-pre-wrap">{f.kind === "tick" ? "Yes" : content[f.name]}</dd></div>)}</dl></More>}
                {mayWrite && (
                  <More label={d.draft ? "Go on writing" : d.signed ? "Correct" : "Write"}>
                    <DocumentForm key={`${d.signed?.number ?? 0}:${d.draft?.version ?? 0}`} admissionId={admissionId} type={d.type} fields={fields} initial={(d.draft?.content ?? d.signed?.content ?? {}) as Record<string, string>}
                      version={d.draft?.version ?? 0} correcting={!!d.signed} reason={d.draft?.reason ?? ""} maySign={d.type !== "CARE_PLAN" || paper.may.inCharge} />
                  </More>
                )}
              </section>
            );
          })}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Handover and incidents</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          {write && (
            <More label="Hand over to the next shift">
              <ActionForm key={handovers[0]?.id} action={actions.giveHandover} hidden={here} submit="Save handover" keep className="flex flex-wrap items-end gap-3">
                <AreaField label="Situation: how the patient is now" name="situation" required rows={2} maxLength={1000} /><AreaField label="Background: why they are here" name="background" required rows={2} maxLength={1000} />
                <AreaField label="Assessment: what you think" name="assessment" required rows={2} maxLength={1000} /><AreaField label="Recommendation: what to do next" name="recommendation" required rows={2} maxLength={1000} />
              </ActionForm>
            </More>
          )}
          {!!handovers.length && <More label={`Earlier handovers (${handovers.length})`}><ul className="divide-y">{handovers.map((x) => <li key={x.id} className="py-2"><p className="text-muted-foreground">{x.givenBy.name}, {dateTimeIn(x.createdAt, zone)} · {x.takenBy ? `taken by ${x.takenBy.name}, ${dateTimeIn(x.takenAt!, zone)}` : "not taken yet"}</p><Sbar row={x} /></li>)}</ul></More>}
          <More label="Report an incident with this patient"><IncidentForm hidden={{ ...here, branchId: a.branchId }} now={`${date}T${clock(minute)}`} /></More>
        </CardContent>
      </Card>
    </>
  );
}

const Sbar = ({ row }: { row: { situation: string; background: string; assessment: string; recommendation: string } }) => (
  <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">{([["Situation", row.situation], ["Background", row.background], ["Assessment", row.assessment], ["Recommendation", row.recommendation]] as const).map(([k, v]) => <div key={k}><dt className="text-muted-foreground">{k}</dt><dd className="whitespace-pre-wrap">{v}</dd></div>)}</dl>
);
