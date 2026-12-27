"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";

import { SelectField, TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";
import { PlaceFields, type Choices } from "@/modules/appointments/components/place-fields";

import { quote, saveVisit } from "../actions";
import type { Quote } from "../desk";
import { COUNTER_KINDS, KIND_LABEL } from "../policy";
import { TenderFields } from "./tender-fields";

export interface CounterFormProps {
  patientId: string;
  requestKey: string;
  choices: Choices;
  branch?: string;
  /** A booking being checked in fixes the place and the doctor. */
  booking?: { id: string; departmentId: string; providerId: string; text: string };
  payers: { id: string; name: string; letterRequired: boolean }[];
  coverages: { id: string; payerId: string | null; payerName: string; policyNumber: string; letterNumber: string | null }[];
  origins: string[];
  referrers: { id: string; name: string }[];
}

const NOTHING = { departmentId: "", providerId: "", type: "OUTPATIENT", kind: "", payerId: "", concession: "", due: "", payLater: false };
const money = (value: string) => `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;

/** Everything for one arrival on one screen. The fee follows the choices as they are made. */
export function CounterForm({ patientId, requestKey, choices, branch, booking, payers, coverages, origins, referrers }: CounterFormProps) {
  const [state, run, pending] = useActionState(saveVisit, {});
  const [v, setV] = useState(NOTHING);
  const [fee, setFee] = useState<Quote | { error: string } | null>(null);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => { form.current?.querySelector<HTMLElement>("select[name=departmentId], select")?.focus(); }, []);

  // Read after React has settled, because choosing a branch or department empties what depends on it.
  const read = () => setTimeout(() => {
    if (!form.current) return;
    const data = new FormData(form.current);
    const f = (name: string) => String(data.get(name) ?? "");
    setV({ departmentId: f("departmentId"), providerId: f("providerId"), type: f("type"), kind: f("kind"), payerId: f("payerId"), concession: f("concession"), due: f("due"), payLater: data.get("payLater") === "on" });
  });
  const place = booking ?? v;
  const { departmentId, providerId } = place;
  useEffect(() => {
    let stale = false;
    const ask = async () => {
      const answer = departmentId ? await quote({ patientId, departmentId, providerId, type: v.type, kind: v.kind, payerId: v.payerId }) : null;
      if (!stale) setFee(answer);
    };
    void ask();
    return () => { stale = true; };
  }, [patientId, departmentId, providerId, v.type, v.kind, v.payerId]);

  const known = fee && !("error" in fee) ? fee : null;
  const emergency = v.type === "EMERGENCY";
  const asking = !!(v.concession.trim() || v.due.trim());
  const payer = payers.find((p) => p.id === v.payerId);
  const policies = coverages.filter((c) => payer && (!c.payerId || c.payerId === payer.id));
  const toPay = known?.patient && !asking && !v.payLater && Number(known.patient) > 0 ? known.patient : "";

  return (
    <form
      ref={form} className="flex flex-col gap-4" onChange={read}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => run(data));
      }}
    >
      <input type="hidden" name="patientId" value={patientId} />
      <input type="hidden" name="requestKey" value={requestKey} />
      <fieldset className="flex flex-wrap items-end gap-3">
        <legend className="mb-2 text-sm font-semibold">Visit</legend>
        {booking ? (
          <>
            <input type="hidden" name="appointmentId" value={booking.id} /><input type="hidden" name="type" value="OUTPATIENT" />
            <p className="basis-full text-sm">{booking.text}</p>
          </>
        ) : (
          <>
            <PlaceFields choices={choices} branch={branch} doctorOptional fixedBranch={choices.branches.length === 1} />
            <SelectField label="Visit type" name="type">
              <option value="OUTPATIENT">Outpatient</option>
              <option value="EMERGENCY">Emergency</option>
            </SelectField>
          </>
        )}
        <SelectField label="Visit kind" name="kind">
          <option value="">{known ? `${KIND_LABEL[known.suggested]} (suggested)` : "As earlier visits suggest"}</option>
          {COUNTER_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </SelectField>
        <TextField label="Reason for coming" name="reason" maxLength={200} className="w-64 max-w-full" />
      </fieldset>

      <fieldset className="flex flex-wrap items-end gap-3">
        <legend className="mb-2 text-sm font-semibold">Who pays</legend>
        <SelectField label="Payer" name="payerId">
          <option value="">The patient</option>
          {payers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </SelectField>
        {payer && (
          <SelectField label={payer.letterRequired ? "Policy with letter number" : "Policy"} name="coverageId" key={payer.id} required={payer.letterRequired}>
            <option value="">{policies.length ? "None" : "No policy on the patient's record"}</option>
            {policies.map((c) => <option key={c.id} value={c.id}>{c.payerName} · {c.policyNumber}{c.letterNumber ? ` · letter ${c.letterNumber}` : ""}</option>)}
          </SelectField>
        )}
      </fieldset>

      <details className="text-sm">
        <summary className="cursor-pointer font-medium">More: case type, how they came, confidential</summary>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <SelectField label="Case type" name="caseType"><option value="GENERAL">General</option><option value="MEDICO_LEGAL">Medico-legal</option></SelectField>
          <SelectField label="How they came" name="origin"><option value="">Not asked</option>{origins.map((o) => <option key={o}>{o}</option>)}</SelectField>
          <SelectField label="Referred by" name="referrerId"><option value="">Nobody</option>{referrers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</SelectField>
          <label className="flex h-9 items-center gap-2"><input type="checkbox" name="isConfidential" /> Confidential: only the treating department sees it</label>
        </div>
      </details>

      <section aria-live="polite" aria-label="Fee" className="rounded-lg border bg-muted/40 p-3 text-sm">
        {fee && "error" in fee ? <p role="alert" className="text-destructive">{fee.error}</p>
          : !departmentId ? <p className="text-muted-foreground">Choose the department and doctor to see the fee.</p>
            : !known ? <p className="text-muted-foreground">Working out the fee…</p>
              : !providerId ? <p>{emergency ? "No doctor chosen: the fee is added when a doctor starts." : "Choose the doctor: the fee is the doctor's."}</p>
                : known.fee === null ? <p>No {KIND_LABEL[known.kind].toLowerCase()} fee is set for this doctor. The visit can be saved, and nothing is charged. Tell an administrator.</p>
                  : (
                    <p className="flex flex-wrap items-baseline gap-x-4">
                      <span className="text-lg font-semibold">To pay {money(known.patient!)}</span>
                      <span className="text-muted-foreground">{known.free ? "Free follow-up" : `${KIND_LABEL[known.kind]} fee ${money(known.fee)}`}{Number(known.payer) > 0 ? ` · payer pays ${money(known.payer!)}` : ""}</span>
                    </p>
                  )}
      </section>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold">Payment</legend>
        <TenderFields amount={toPay} />
        {emergency && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="payLater" /> Emergency: collect the money later</label>}
      </fieldset>

      <details className="text-sm">
        <summary className="cursor-pointer font-medium">Ask for a concession or a due</summary>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <TextField label="Concession (₹ or %)" name="concession" maxLength={20} placeholder="100 or 10%" className="w-36" />
          <TextField label="Due: to be paid later (₹)" name="due" inputMode="decimal" maxLength={20} className="w-36" />
          <TextField label="Reason" name="approvalReason" maxLength={300} required={asking} className="w-72 max-w-full" />
          <p className="basis-full text-muted-foreground">The visit is saved now and shows as payment due. The bill is made on the patient&apos;s account once someone else has approved.</p>
        </div>
      </details>

      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      <div><Button type="submit" disabled={pending}>{asking ? "Save and ask for approval" : v.payLater ? "Save" : "Save and print"}</Button></div>
    </form>
  );
}
