"use client";

import { useState } from "react";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";

import { admit } from "../actions";
import { KIND_LABEL } from "../policy";
import { AttendantFields, BedOptions, DoctorOptions, money, TenderFields, type DoctorChoices, type VacantBed } from "./fields";

interface Props extends DoctorChoices {
  hidden: Record<string, string>;
  beds: VacantBed[];
  payers: { id: string; name: string; letterRequired: boolean; allowedRate: number | null; bedType: string | null }[];
  coverages: { id: string; payerId: string | null; label: string; hasLetter: boolean }[];
  initial: { kind: string; bedId: string; departmentId: string; doctorId: string; diagnosis: string; expected: string; bedTypeId: string };
  contact: { name: string; relationship: string; phone: string | null } | null;
  today: string;
  mayPay: boolean;
  counterOpen: boolean;
  mayEstimate: boolean;
}

const group = "flex flex-wrap items-end gap-3 rounded-lg border p-3";

/** Choices depend on one another: the department's doctors, and a warning when the bed is above what the payer allows. */
export function AdmitForm({ departments, doctors, beds, payers, coverages, initial, contact, hidden, today, mayPay, counterOpen, mayEstimate }: Props) {
  const [department, setDepartment] = useState(initial.departmentId);
  const [payerId, setPayer] = useState("");
  const [bedId, setBed] = useState(beds.some((b) => b.id === initial.bedId) ? initial.bedId : "");
  const [type, setType] = useState(beds.some((b) => b.typeId === initial.bedTypeId) && !bedId ? initial.bedTypeId : "");
  const payer = payers.find((p) => p.id === payerId);
  const bed = beds.find((b) => b.id === bedId);
  const above = !!payer && payer.allowedRate !== null && !!bed?.rate && bed.rate > payer.allowedRate;
  const own = coverages.filter((c) => !c.payerId || c.payerId === payerId);
  const types = [...new Map(beds.map((b) => [b.typeId, b.type])).entries()];
  return (
    <ActionForm keep action={admit} hidden={hidden} submit="Admit" className="flex flex-col items-start gap-4">
      <fieldset className={group}>
        <legend className="px-1 text-sm font-semibold">Admission</legend>
        <SelectField label="Kind" name="kind" defaultValue={initial.kind}>{Object.entries(KIND_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</SelectField>
        <SelectField label="Department" name="departmentId" required value={department} onChange={(e) => setDepartment(e.target.value)}>
          <option value="" disabled>Choose…</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </SelectField>
        <SelectField key={department} label="Main doctor" name="mainDoctorId" required defaultValue={department === initial.departmentId ? initial.doctorId : ""}>
          <option value="" disabled>Choose…</option>
          {doctors.filter((d) => d.departmentId === department).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </SelectField>
        <SelectField label="Second doctor (optional)" name="secondDoctor"><option value="">None</option><DoctorOptions departments={departments} doctors={doctors} /></SelectField>
        <TextField label="Provisional diagnosis" name="diagnosis" required maxLength={300} defaultValue={initial.diagnosis} className="w-72 max-w-full" />
        <TextField label="Expected discharge" name="expectedDischargeOn" type="date" min={today} defaultValue={initial.expected} className="w-40" />
      </fieldset>
      <fieldset className={group}>
        <legend className="px-1 text-sm font-semibold">Who pays, and the bed</legend>
        <SelectField label="Payer" name="payerId" value={payerId} onChange={(e) => setPayer(e.target.value)}>
          <option value="">The patient</option>
          {payers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </SelectField>
        {payer && (
          <SelectField key={payerId} label={payer.letterRequired ? "Policy, with letter number" : "Policy"} name="coverageId" required={payer.letterRequired} defaultValue="">
            <option value="">{payer.letterRequired ? "Choose…" : "None"}</option>
            {own.map((c) => <option key={c.id} value={c.id} disabled={payer.letterRequired && !c.hasLetter}>{c.label}{payer.letterRequired && !c.hasLetter ? " (no letter number)" : ""}</option>)}
          </SelectField>
        )}
        <SelectField label="Bed type" value={type} onChange={(e) => { setType(e.target.value); setBed(""); }}>
          <option value="">Any</option>
          {types.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </SelectField>
        <SelectField label="Bed" name="bedId" required value={bedId} onChange={(e) => setBed(e.target.value)} className="h-9 w-72 max-w-full rounded-md border border-input bg-background px-2 text-sm font-normal">
          <option value="" disabled>{beds.length ? "Choose a vacant bed…" : "No vacant bed"}</option>
          <BedOptions beds={type ? beds.filter((b) => b.typeId === type) : beds} allowedRate={payer?.allowedRate ?? null} />
        </SelectField>
        {above && (
          <p role="status" className="basis-full text-sm text-destructive">
            Warning: {payer.name} agreed to {payer.bedType} ({money(payer.allowedRate!)} a day). This bed is {money(bed.rate!)} a day. Tell the patient about the difference before admitting.
          </p>
        )}
      </fieldset>
      <fieldset className={group}>
        <legend className="px-1 text-sm font-semibold">Attendant</legend>
        <AttendantFields name={contact?.name} relation={contact?.relationship} phone={contact?.phone} />
      </fieldset>
      {(mayEstimate || mayPay) && (
        <details className="w-full" open={mayPay}>
          <summary className="cursor-pointer text-sm font-semibold">Estimate and advance</summary>
          <div className={`mt-2 ${group}`}>
            {mayEstimate && <><TextField label="Estimate given (₹)" name="estimate" inputMode="decimal" className="w-36" /><TextField label="What the estimate covers" name="estimateDetails" maxLength={1000} className="w-72 max-w-full" /></>}
            {mayPay && <TenderFields optional />}
            {mayPay && !counterOpen && <p className="basis-full text-sm text-muted-foreground">Your cash counter is closed. Open it before taking cash; other ways of paying work without it.</p>}
          </div>
        </details>
      )}
    </ActionForm>
  );
}
