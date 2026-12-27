/** Form F: filled in by radiology, signed by the radiologist, then frozen. */
import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { dateTimeIn } from "@/modules/appointments/policy";

import * as actions from "../actions";
import { DOCTOR_DECLARATION, FORM_F_INDICATIONS, FORM_F_LABELS as L, FORM_F_PROCEDURES, missingInFormF, PATIENT_DECLARATION, type FormF } from "../policy";

export function FormFSection({ requestId, form, start, maySign, zone }: {
  requestId: string;
  form: { id: string; number: string; version: number; signedAt: Date | null; content: FormF } | null;
  start: FormF;
  maySign: boolean;
  zone: string;
}) {
  if (form?.signedAt) {
    return <p className="text-sm">{form.number} · signed {dateTimeIn(form.signedAt, zone)} · <Link className="underline" prefetch={false} href={`/print/form-f/${form.id}`}>Print Form F</Link></p>;
  }
  const v = form?.content ?? start;
  const missing = form ? missingInFormF(form.content) : [];
  return (
    <div className="flex flex-col gap-4 text-sm">
      <ActionForm keep action={actions.saveFormF} hidden={{ id: requestId, version: form?.version ?? 0 }} submit="Save Form F" className="flex flex-wrap items-end gap-3">
        <p className="basis-full">{L.patientName}: {start.patientName} · {L.age}: {start.age} <span className="text-muted-foreground">(from the patient record)</span></p>
        <TextField label={L.relativeName} name="relativeName" defaultValue={v.relativeName} maxLength={120} />
        <TextField label={L.address} name="address" defaultValue={v.address} maxLength={300} className="w-80 max-w-full" />
        <TextField label={L.livingSons} name="livingSons" defaultValue={v.livingSons} inputMode="numeric" maxLength={2} className="w-28" />
        <TextField label={L.livingDaughters} name="livingDaughters" defaultValue={v.livingDaughters} inputMode="numeric" maxLength={2} className="w-28" />
        <TextField label={L.referredBy} name="referredBy" defaultValue={v.referredBy} maxLength={120} />
        <TextField label={L.lastPeriod} name="lastPeriod" type="date" defaultValue={v.lastPeriod} />
        <TextField label={`or ${L.weeks.toLowerCase()}`} name="weeks" defaultValue={v.weeks} inputMode="numeric" maxLength={2} className="w-32" />
        <SelectField label={L.procedure} name="procedure" defaultValue={v.procedure}>{FORM_F_PROCEDURES.map((p) => <option key={p} value={p}>{p}</option>)}</SelectField>
        <label className="flex min-w-0 max-w-full flex-col gap-1 font-medium">{L.indication}
          <select name="indication" defaultValue={v.indication} className="h-9 w-96 max-w-full rounded-md border border-input bg-background px-2 font-normal">
            <option value="">Choose…</option>
            {FORM_F_INDICATIONS.map((i) => <option key={i} value={i}>{i}</option>)}
          </select>
        </label>
        <TextField label={L.date} name="date" type="date" defaultValue={v.date < start.date ? start.date : v.date} />
        <TextField label={L.resultTo} name="resultTo" defaultValue={v.resultTo} maxLength={120} />
        <label className="flex basis-full items-start gap-2"><input type="checkbox" name="patientDeclared" defaultChecked={v.patientDeclared} className="mt-1" /><span><strong>The patient signed:</strong> {PATIENT_DECLARATION}</span></label>
        <label className="flex basis-full items-start gap-2"><input type="checkbox" name="doctorDeclared" defaultChecked={v.doctorDeclared} className="mt-1" /><span><strong>The doctor declares:</strong> {DOCTOR_DECLARATION}</span></label>
      </ActionForm>
      {form && !!missing.length && <p>Still empty: {missing.join(", ")}.</p>}
      {form && !missing.length && (maySign
        ? <ActionForm action={actions.signFormF} hidden={{ id: requestId, version: form.version }} submit="Sign Form F" />
        : <p className="text-muted-foreground">Complete. The radiologist signs it before the scan.</p>)}
    </div>
  );
}
