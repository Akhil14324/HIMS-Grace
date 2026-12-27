/** Small shared inputs of the in-patient forms. */
import { SelectField, TextField } from "@/components/shared/fields";

import { RELATIONS } from "../policy";

export interface VacantBed { id: string; code: string; ward: string; type: string; typeId: string; rate: number | null; reserved: boolean }
export interface DoctorChoices { departments: { id: string; name: string }[]; doctors: { id: string; name: string; departmentId: string }[] }

export const money = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** Vacant beds by ward. One dearer than the payer allows says so. */
export function BedOptions({ beds, allowedRate }: { beds: VacantBed[]; allowedRate: number | null }) {
  return [...new Set(beds.map((b) => b.ward))].map((ward) => (
    <optgroup key={ward} label={ward}>
      {beds.filter((b) => b.ward === ward).map((b) => (
        <option key={b.id} value={b.id}>
          {b.code} · {b.type}{b.rate ? ` · ${money(b.rate)} a day` : ""}{b.reserved ? " · reserved for this patient" : ""}{allowedRate !== null && b.rate !== null && b.rate > allowedRate ? " · above the payer's bed type" : ""}
        </option>
      ))}
    </optgroup>
  ));
}

/** Doctors by department; the value is "department:doctor". */
export function DoctorOptions({ departments, doctors }: DoctorChoices) {
  return departments.map((d) => (
    <optgroup key={d.id} label={d.name}>
      {doctors.filter((x) => x.departmentId === d.id).map((x) => <option key={x.id} value={`${d.id}:${x.id}`}>{x.name}</option>)}
    </optgroup>
  ));
}

export function AttendantFields({ name, relation, phone }: { name?: string | null; relation?: string | null; phone?: string | null }) {
  return (
    <>
      <TextField label="Attendant's name" name="attendantName" required maxLength={120} defaultValue={name ?? ""} />
      <SelectField label="Relation to the patient" name="attendantRelation" required defaultValue={relation ?? ""}>
        <option value="" disabled>Choose…</option>
        {[...new Set([...(relation ? [relation] : []), ...RELATIONS])].map((r) => <option key={r}>{r}</option>)}
      </SelectField>
      <TextField label="Attendant's phone" name="attendantPhone" type="tel" required maxLength={20} defaultValue={phone ?? ""} />
    </>
  );
}

export function TenderFields({ optional = false }: { optional?: boolean }) {
  return (
    <>
      <TextField label="Amount received (₹)" name="amount" inputMode="decimal" required={!optional} className="w-36" />
      <SelectField label="Paid by" name="mode">
        <option value="CASH">Cash</option><option value="UPI">UPI</option><option value="CARD">Card</option><option value="BANK">Bank transfer</option><option value="CHEQUE">Cheque</option>
      </SelectField>
      <TextField label="Reference number (not for cash)" name="reference" maxLength={100} />
    </>
  );
}
