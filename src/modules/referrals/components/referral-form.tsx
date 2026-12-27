"use client";

import { useState } from "react";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { dateTimeIn } from "@/modules/appointments/policy";

import { sendReferral } from "../actions";
import type { referralForm } from "../service";

export function ReferralForm({ encounterId, requestKey, form, zone }: { encounterId: string; requestKey: string; form: Awaited<ReturnType<typeof referralForm>>; zone: string }) {
  const [department, setDepartment] = useState("");
  return (
    <ActionForm action={sendReferral} hidden={{ encounterId, requestKey }} submit="Send referral" keep className="mt-2 flex flex-wrap items-end gap-2">
      <SelectField label="To department" name="toDepartmentId" required value={department} onChange={(e) => setDepartment(e.target.value)}>
        <option value="" disabled>Choose…</option>
        {form.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </SelectField>
      <SelectField key={department} label="To doctor" name="toDoctorId" defaultValue="">
        <option value="">Any doctor of the department</option>
        {form.doctors.filter((d) => d.departmentId === department).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </SelectField>
      <SelectField label="How urgent" name="urgency" defaultValue="ROUTINE">
        <option value="ROUTINE">Routine</option><option value="URGENT">Urgent</option><option value="EMERGENCY">Emergency</option>
      </SelectField>
      <TextField label="Reason for the referral" name="reason" required maxLength={500} className="w-80 max-w-full" />
      <TextField label="Notes (optional)" name="notes" maxLength={1000} className="w-80 max-w-full" />
      {!!form.records.length && (
        <fieldset className="basis-full text-sm">
          <legend className="font-medium">Send along</legend>
          {form.records.map((r) => <label key={r.id} className="flex items-center gap-2 py-0.5"><input type="checkbox" name="recordId" value={r.id} /> {r.name}, {dateTimeIn(r.at, zone)}</label>)}
        </fieldset>
      )}
    </ActionForm>
  );
}
