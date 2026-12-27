/** The medicine chart of one patient, prescribing on the ward, and what the ward asks of the pharmacy. */
import { randomUUID } from "node:crypto";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Actor } from "@/modules/access/service";
import { dateTimeIn, localParts, timeIn } from "@/modules/appointments/policy";
import { PrescriptionLines } from "@/modules/prescribing/components/lines";
import { PrescriptionForm } from "@/modules/prescribing/components/prescription-form";
import { medicineChoices, prescriptionsOf } from "@/modules/prescribing/service";

import * as actions from "../actions";
import { DOSE_LABEL } from "../policy";
import { clinicalAdmission, isDoctorAt, medicineChart, wardSupplies } from "../service";
import { More } from "./parts";

const REQUEST_LABEL = { REQUESTED: "Asked", PART_ISSUED: "Part sent", ISSUED: "Sent", RECEIVED: "Received", CANCELLED: "Withdrawn" };

export async function MedicinesTab({ actor, admissionId }: { actor: Actor; admissionId: string }) {
  const a = await clinicalAdmission(actor, admissionId);
  const doctor = a.status === "ADMITTED" && isDoctorAt(actor, a);
  const [chart, supplies, prescriptions, choices] = await Promise.all([
    medicineChart(actor, admissionId), wardSupplies(actor, admissionId), doctor ? prescriptionsOf(actor, { admissionId, current: true }) : [], doctor ? medicineChoices(a.branchId) : null,
  ]);
  const zone = chart.timezone, path = `/ipd/admissions/${admissionId}`, place = { admissionId };
  const today = localParts(new Date(), zone).date;
  const when = (at: Date) => (localParts(at, zone).date === today ? timeIn(at, zone) : dateTimeIn(at, zone));
  const draft = prescriptions.find((p) => p.status === "DRAFT" && p.doctorId === actor.userId);
  const stocked = chart.current.filter((c) => c.itemId);

  const give = (m: { lineId: string; medicine: string; highRisk: boolean }, dueAt: Date | null, mayGive: boolean) => (
    <ActionForm action={actions.recordDose} hidden={{ lineId: m.lineId, dueAt: dueAt?.toISOString() ?? "" }} submit="Record" keep className="flex flex-wrap items-end gap-2">
      {mayGive && <TextField label="Patient ID, from the wristband" name="patientId" className="w-52" maxLength={40} />}
      <SelectField label="What was done" name="status" defaultValue={mayGive ? "GIVEN" : "HELD"} className="h-9 rounded-md border border-input bg-background px-2 text-sm font-normal">
        {Object.entries(DOSE_LABEL).filter(([k]) => mayGive || k !== "GIVEN").map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </SelectField>
      {mayGive && m.highRisk && chart.secondCheck && (
        <SelectField label="Checked by a second nurse" name="checkedById" defaultValue=""><option value="">Choose…</option>{chart.checkers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</SelectField>
      )}
      <TextField label="Reason, if not given" name="reason" className="w-48" maxLength={300} />
    </ActionForm>
  );
  const name = (m: { medicine: string; generic: string | null; highRisk: boolean }) => (
    <><span className="font-medium">{m.medicine}</span>{m.generic && <span className="text-muted-foreground"> {m.generic}</span>}{m.highRisk && <> <Badge variant="destructive">High risk</Badge></>}</>
  );

  return (
    <>
      <Card>
        <CardHeader><CardTitle>Doses to give now</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          {chart.now.length ? (
            <ul className="divide-y" aria-label="Doses due">
              {chart.now.map((d) => (
                <li key={`${d.lineId}${d.dueAt.getTime()}`} className="flex flex-col gap-2 py-3">
                  <p className="flex flex-wrap items-center gap-2">
                    <Badge variant={d.state === "OVERDUE" ? "destructive" : "secondary"}>{d.state === "OVERDUE" ? "Overdue" : "Due"} {when(d.dueAt)}</Badge>
                    <span>{name(d)}</span><span className="font-medium">{d.dose}</span><span>{d.route}</span>{d.instructions && <span className="text-muted-foreground">{d.instructions}</span>}
                  </p>
                  {!d.mayGive && <p className="text-muted-foreground">Stopped since, or more than a day late: it can only be recorded as not given.</p>}
                  {give(d, d.dueAt, d.mayGive)}
                </li>
              ))}
            </ul>
          ) : <p className="text-muted-foreground">{chart.open ? "Nothing is due now." : "This stay has ended."}</p>}
          {!!chart.later.length && <More label={`Later (${chart.later.length})`}><ul className="divide-y">{chart.later.map((d) => <li key={`${d.lineId}${d.dueAt.getTime()}`} className="py-1">{when(d.dueAt)} · {d.medicine} · {d.dose} · {d.route}</li>)}</ul></More>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Current medicines</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          {chart.current.length ? (
            <ul className="divide-y" aria-label="Current medicines">
              {chart.current.map((m) => (
                <li key={m.lineId} className="flex flex-col gap-1 py-2">
                  <p>{name(m)} {m.whenNeeded && <Badge variant="outline">When needed</Badge>}</p>
                  <p>{m.timing} · {m.route}{m.instructions && ` · ${m.instructions}`}</p>
                  <p className="text-muted-foreground">{m.doctor} · last given {m.lastGiven ? when(m.lastGiven) : "not yet"}</p>
                  {m.whenNeeded && chart.open && <More label="Give now">{give(m, null, true)}</More>}
                </li>
              ))}
            </ul>
          ) : <p className="text-muted-foreground">No medicines are prescribed for this stay.</p>}
          {doctor && choices && (
            <>
              <More label={draft ? "Go on with your draft prescription" : "Prescribe"} open={!!draft}><PrescriptionForm key={`${prescriptions.length}:${draft?.version ?? 0}`} place={place} path={path} choices={choices} initial={draft?.lines.map((l) => l.form)} version={draft?.version ?? 0} /></More>
              {prescriptions.filter((p) => p.status === "ISSUED").map((p) => (
                <More key={p.id} label={`Stop or change ${p.number}, ${p.doctor.name}`}>
                  <PrescriptionLines lines={p.lines} path={path} mayStop />
                  <More label="Replace the whole prescription"><PrescriptionForm place={place} path={path} choices={choices} initial={p.lines.filter((l) => !l.stoppedAt).map((l) => l.form)} replaces={p.id} /></More>
                </More>
              ))}
            </>
          )}
          {!!chart.ended.length && <More label={`Stopped or finished (${chart.ended.length})`}><ul className="divide-y">{chart.ended.map((m) => <li key={m.lineId} className="py-1">{m.medicine} · {m.timing} · {m.reason}</li>)}</ul></More>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Recorded</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto text-sm">
          {chart.records.length ? (
            <table className="w-full min-w-[36rem] text-left">
              <thead className="text-muted-foreground"><tr>{["Due", "Medicine", "What was done", "By"].map((t) => <th key={t} className="py-1 font-normal">{t}</th>)}</tr></thead>
              <tbody>{chart.records.map((r) => (
                <tr key={r.id} className="border-t align-top"><td className="py-1">{when(r.dueAt)}</td><td>{r.medicine}, {r.dose}, {r.route}</td>
                  <td><Badge variant={r.status === "GIVEN" ? "secondary" : "outline"}>{DOSE_LABEL[r.status]}</Badge> at {when(r.recordedAt)}{r.reason && `: ${r.reason}`}</td><td>{r.by}{r.checkedBy && `, checked by ${r.checkedBy}`}</td></tr>
              ))}</tbody>
            </table>
          ) : <p className="text-muted-foreground">No dose has been recorded.</p>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Pharmacy and ward store</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          {supplies.requests.length ? (
            <ul className="divide-y" aria-label="Requests to the pharmacy">
              {supplies.requests.map((r) => {
                const arriving = r.medicineRequestLines.filter((l) => l.issuedQuantity.gt(l.receivedQuantity));
                return (
                  <li key={r.id} className="flex flex-col gap-2 py-2">
                    <p><Badge variant={arriving.length ? "default" : "secondary"}>{arriving.length ? "To receive" : REQUEST_LABEL[r.status]}</Badge> {r.number} · {r.store.name} · {when(r.createdAt)}{r.priority !== "ROUTINE" && " · urgent"}{r.cancelReason && ` · ${r.cancelReason}`}</p>
                    <p className="text-muted-foreground">{r.medicineRequestLines.map((l) => `${l.item.name}: asked ${l.quantity}, sent ${l.issuedQuantity}, received ${l.receivedQuantity}`).join(" · ")}</p>
                    {supplies.open && !!arriving.length && (
                      <ActionForm action={actions.receiveMedicines} hidden={{ id: r.id, version: r.version }} submit="Received" keep>
                        {arriving.map((l) => <TextField key={l.id} label={`${l.item.name}, ${l.item.unit}`} name={`q:${l.id}`} inputMode="decimal" className="w-24" defaultValue={String(l.issuedQuantity.minus(l.receivedQuantity))} />)}
                      </ActionForm>
                    )}
                    {supplies.open && !arriving.length && (r.status === "REQUESTED" || r.status === "PART_ISSUED") && (
                      <More label="No longer needed"><ActionForm action={actions.closeRequest} hidden={{ id: r.id, version: r.version }} submit="Withdraw" variant="outline"><TextField label="Reason" name="reason" required maxLength={300} /></ActionForm></More>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : <p className="text-muted-foreground">Nothing was asked of the pharmacy for this stay.</p>}
          {supplies.open && (
            <>
              <More label="Ask the pharmacy">
                {stocked.length && supplies.pharmacies.length ? (
                  <ActionForm key={supplies.requests[0]?.id} action={actions.askPharmacy} hidden={{ admissionId, requestKey: randomUUID() }} submit="Send request" keep className="flex flex-wrap items-end gap-3">
                    {stocked.map((m) => <TextField key={m.lineId} label={`${m.medicine}, ${m.unit}`} name={`q:${m.lineId}`} inputMode="decimal" className="w-28" placeholder="0" />)}
                    <SelectField label="Pharmacy" name="storeId">{supplies.pharmacies.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</SelectField>
                    <label className="flex items-center gap-2"><input type="checkbox" name="urgent" /> Urgent</label>
                  </ActionForm>
                ) : <p className="text-muted-foreground">{supplies.pharmacies.length ? "No current medicine is in the hospital's list." : "This branch has no pharmacy store."}</p>}
              </More>
              {supplies.issued.some((s) => s.lines.some((l) => l.left.gt(0))) && (
                <More label="Send unused medicines back">
                  {supplies.issued.map((s) => ({ ...s, lines: s.lines.filter((l) => l.left.gt(0)) })).filter((s) => s.lines.length).map((s) => (
                    <ActionForm key={`${s.id}${s.lines.map((l) => l.left)}`} action={actions.returnMedicines} hidden={{ saleId: s.id, requestKey: randomUUID() }} submit="Send back" variant="outline" keep className="flex flex-wrap items-end gap-3 border-t pt-2">
                      <p className="basis-full text-muted-foreground">{s.number}, {when(s.createdAt)}</p>
                      {s.lines.map((l) => <TextField key={l.id} label={`${l.name}, up to ${l.left} ${l.unit}`} name={`q:${l.id}`} inputMode="decimal" className="w-28" placeholder="0" />)}
                      <TextField label="Reason" name="reason" required maxLength={300} />
                    </ActionForm>
                  ))}
                </More>
              )}
              {!!supplies.stores.length && (
                <More label="Record something used from the ward store">
                  {supplies.stores.some((s) => s.items.length) ? (
                    <ActionForm key={supplies.used[0]?.id} action={actions.takeFromStore} hidden={{ admissionId, requestKey: randomUUID() }} submit="Save" keep>
                      <SelectField label="Item" name="item" required defaultValue=""><option value="" disabled>Choose…</option>{supplies.stores.map((s) => <optgroup key={s.id} label={s.name}>{s.items.map((i) => <option key={i.id} value={`${s.id}:${i.id}`}>{[i.name, i.strength].filter(Boolean).join(" ")} ({i.unit})</option>)}</optgroup>)}</SelectField>
                      <TextField label="How many" name="quantity" inputMode="decimal" required className="w-24" maxLength={8} />
                    </ActionForm>
                  ) : <p className="text-muted-foreground">The ward store is empty.</p>}
                </More>
              )}
            </>
          )}
          {!!supplies.used.length && <More label={`Used from the ward store (${supplies.used.length})`}><ul className="divide-y">{supplies.used.map((u) => <li key={u.id} className="py-1">{when(u.createdAt)} · {u.pharmacySaleLines.map((l) => `${l.item.name} ${l.quantity} ${l.item.unit}`).join(", ")}</li>)}</ul></More>}
        </CardContent>
      </Card>
    </>
  );
}
