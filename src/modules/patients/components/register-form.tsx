"use client";

import Link from "next/link";
import { startTransition, useActionState } from "react";

import { SelectField, TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";

import { registerPatient, type RegisterState } from "../actions";
import { IDENTIFIER_TYPES } from "../policy";
import { CoverageFields, type PayerChoice } from "./coverage-fields";
import { DemographicsFields, type FieldChoices } from "./demographics-fields";

export function RegisterForm({ choices, payers, requestKey }: { choices: FieldChoices; payers: PayerChoice[] | null; requestKey: string }) {
  const [state, run, pending] = useActionState<RegisterState, FormData>(registerPatient, {});
  return (
    <form
      className="flex flex-col gap-4"
      // Submitted by hand, so that nothing typed is cleared when the server asks for more.
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => run(data));
      }}
    >
      <input type="hidden" name="requestKey" value={requestKey} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="temporary" /> Temporary record: an emergency patient not yet identified
      </label>
      <div className="flex flex-wrap items-end gap-3"><DemographicsFields withAge choices={choices} /></div>
      <fieldset className="flex flex-wrap items-end gap-3">
        <legend className="mb-2 text-sm font-medium">Guardian or relative (a guardian with a phone is required under 18)</legend>
        <TextField label="Guardian name" name="guardianName" maxLength={120} />
        <TextField label="Relationship" name="guardianRelationship" maxLength={60} />
        <TextField label="Guardian phone" name="guardianPhone" inputMode="tel" maxLength={20} />
      </fieldset>
      <details>
        <summary className="w-fit cursor-pointer text-sm font-medium">Allergies (optional)</summary>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" name="noKnownAllergies" className="size-4" /> No known allergies</label>
          <TextField label="or allergic to" name="substance" maxLength={120} />
          <TextField label="Reaction" name="reaction" maxLength={200} />
          <SelectField label="Severity" name="severity" defaultValue="">
            <option value="">Not known</option><option value="MILD">mild</option><option value="MODERATE">moderate</option><option value="SEVERE">severe</option>
          </SelectField>
          <p className="basis-full text-xs text-muted-foreground">For a medicine, type its generic name, so that doctors are warned when prescribing it.</p>
        </div>
      </details>
      {payers && (
        <details>
          <summary className="w-fit cursor-pointer text-sm font-medium">Insurance or company (optional)</summary>
          <div className="mt-2 flex flex-wrap items-end gap-3"><CoverageFields payers={payers} /></div>
        </details>
      )}
      <details>
        <summary className="w-fit cursor-pointer text-sm font-medium">Other identifier (optional)</summary>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <SelectField label="Kind" name="identifierType" defaultValue="">
            <option value="">None</option>
            {IDENTIFIER_TYPES.map((t) => <option key={t} value={t}>{t.replace("_", " ")}</option>)}
          </SelectField>
          <TextField label="Number" name="identifierValue" maxLength={60} />
        </div>
      </details>

      {state.matches && (
        <div role="alert" className="flex flex-col gap-2 rounded-lg border border-destructive p-3 text-sm">
          <p className="font-medium">This may already be registered. Check before creating a new record. Each opens in a new tab, so nothing typed here is lost.</p>
          <ul className="divide-y" aria-label="Possible duplicates">
            {state.matches.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                <Link className="underline" href={`/patients/${m.id}`} target="_blank" rel="noopener">{m.uhid} · {m.name}</Link>
                <span className="text-muted-foreground">{m.age} · {m.mobile} · {m.why.toLowerCase()}</span>
              </li>
            ))}
          </ul>
          <TextField label="If this is a different person, say why" name="duplicateReason" maxLength={300} className="w-96 max-w-full" />
        </div>
      )}
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      <div><Button type="submit" disabled={pending}>{state.matches ? "Register anyway" : "Register patient"}</Button></div>
    </form>
  );
}
