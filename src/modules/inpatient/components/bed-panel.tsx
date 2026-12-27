/** What can be done with one bed, and who was in it lately. */
import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Actor } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";

import * as actions from "../actions";
import { getBed, listAdvice, mayAdmit } from "../service";
import { StandingMark } from "./board";

export async function BedPanel({ actor, bedId, close }: { actor: Actor; bedId: string; close: string }) {
  const bed = await getBed(actor, bedId);
  if (!bed) return null;
  const zone = bed.branch.timezone;
  const hidden = { id: bed.id, version: bed.version };
  const open = bed.stays.find((s) => !s.toAt);
  const empty = !open;
  const waiting = empty && bed.standing === "VACANT" && bed.mayReserve ? (await listAdvice(actor, bed.branchId)).filter((r) => r.patient) : [];
  const change = (state: string, submit: string, variant: "default" | "outline" = "outline") => <ActionForm key={state} action={actions.setBedState} hidden={{ ...hidden, state }} submit={submit} variant={variant} />;
  return (
    <Card id="bed" aria-label={`Bed ${bed.code}`}>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-3">
          <span>Bed {bed.code}</span><span className="text-sm font-normal text-muted-foreground">{bed.location.name} · {bed.bedType.name}</span><StandingMark standing={bed.standing} />
          <Link className="ml-auto text-sm font-normal underline" href={close} scroll={false}>Close</Link>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {open && (open.patient ? (
          <p>
            <Link className="font-medium underline" href={`/ipd/admissions/${open.admission.id}`}>{open.patient.name} · {open.patient.uhid}</Link>
            {" "}under {open.admission.mainDoctor.name}, in this bed since {dateTimeIn(open.fromAt, zone)}
          </p>
        ) : <p className="text-muted-foreground">There is a patient in this bed whom your role does not open.</p>)}
        {open?.patient && <p className="text-muted-foreground">To move the patient, open the admission.</p>}
        {bed.reservedFor && (
          <p>Reserved{bed.reservedFor.patient ? ` for ${bed.reservedFor.patient.name} · ${bed.reservedFor.patient.uhid}` : ""}{bed.reservedFor.until ? ` until ${dateTimeIn(bed.reservedFor.until, zone)}` : ""}</p>
        )}
        {empty && (
          <div className="flex flex-wrap items-end gap-3">
            {(bed.standing === "VACANT" || bed.standing === "RESERVED") && mayAdmit(actor, bed.branchId) && (
              <Link className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground"
                href={`/ipd/admit?bed=${bed.id}${bed.reservedFor?.patient ? `&patient=${bed.reservedFor.patient.id}` : ""}`}>Admit to this bed</Link>
            )}
            {bed.reservedFor && bed.mayReserve && <ActionForm action={actions.liftReservation} hidden={hidden} submit="Lift reservation" variant="outline" />}
            {bed.mayManage && (bed.standing === "CLEANING" ? [change("READY", "Bed ready", "default"), change("OUT_OF_USE", "Out of use")]
              : bed.standing === "OUT_OF_USE" ? change("READY", "Back in use", "default") : [change("CLEANING", "Needs cleaning"), change("OUT_OF_USE", "Out of use")])}
          </div>
        )}
        {empty && !bed.mayManage && <p className="text-muted-foreground">Marking a bed ready or out of use is for this ward&apos;s nurses and doctors, and the Hospital Admin.</p>}
        {!!waiting.length && (
          <details>
            <summary className="cursor-pointer">Reserve this bed</summary>
            <ActionForm action={actions.reserveBed} hidden={hidden} submit="Reserve" className="mt-2 flex flex-wrap items-end gap-2">
              <SelectField label="For" name="patientId" required defaultValue="">
                <option value="" disabled>Advised to be admitted…</option>
                {waiting.map((r) => <option key={r.id} value={r.patientId}>{r.patient!.name} · {r.patient!.uhid}</option>)}
              </SelectField>
              <TextField label="For how many hours" name="hours" type="number" min={1} max={168} defaultValue={12} required className="w-28" />
            </ActionForm>
          </details>
        )}
        <details>
          <summary className="cursor-pointer">Who has been in this bed</summary>
          <ul aria-label="Recent stays" className="mt-1 divide-y">
            {bed.stays.map((s) => (
              <li key={s.id} className="py-1">{dateTimeIn(s.fromAt, zone)} to {s.toAt ? dateTimeIn(s.toAt, zone) : "now"} · {s.patient ? <Link className="underline" href={`/ipd/admissions/${s.admission.id}`}>{s.patient.name} · {s.patient.uhid}</Link> : "Patient not open to your role"}</li>
            ))}
            {!bed.stays.length && <li className="py-1 text-muted-foreground">Nobody yet.</li>}
          </ul>
        </details>
      </CardContent>
    </Card>
  );
}
