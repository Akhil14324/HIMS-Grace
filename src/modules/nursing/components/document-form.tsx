"use client";

import { startTransition, useActionState } from "react";

import { SelectField, TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";

import { saveDocument } from "../actions";
import type { Field } from "../policy";
import { AreaField } from "./parts";

/** An assessment or care plan: a draft can be kept, or signed. What was typed stays when something is refused. */
export function DocumentForm({ admissionId, type, fields, initial, version, correcting, reason, maySign }: {
  admissionId: string;
  type: string;
  fields: readonly Field[];
  initial: Record<string, string>;
  version: number;
  /** A signed one exists, so a reason is needed. */
  correcting: boolean;
  reason: string;
  maySign: boolean;
}) {
  const [state, run, pending] = useActionState(saveDocument, {});
  return (
    <form className="flex flex-col gap-3" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
      startTransition(() => run(data));
    }}>
      {Object.entries({ admissionId, type, version }).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <div className="flex flex-wrap items-end gap-3">
        {fields.map((f) => {
          const label = f.required ? `${f.label} *` : f.label;
          if (f.kind === "area") return <AreaField key={f.name} label={label} name={f.name} defaultValue={initial[f.name]} rows={2} />;
          if (f.kind === "choice") return <SelectField key={f.name} label={label} name={f.name} defaultValue={initial[f.name] ?? ""}><option value="">Choose…</option>{f.options!.map((o) => <option key={o}>{o}</option>)}</SelectField>;
          if (f.kind === "tick") return <label key={f.name} className="flex w-full items-center gap-2 text-sm"><input type="checkbox" name={f.name} value="yes" defaultChecked={!!initial[f.name]} /> {label}</label>;
          return <TextField key={f.name} label={label} name={f.name} defaultValue={initial[f.name]} maxLength={300} className="w-80 max-w-full" />;
        })}
        {correcting && <TextField label="Reason for the correction *" name="reason" defaultValue={reason} required maxLength={300} className="w-80 max-w-full" />}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" variant="outline" disabled={pending}>Save draft</Button>
        {maySign && <Button type="submit" size="sm" name="sign" value="1" disabled={pending}>Sign</Button>}
        <span className="text-xs text-muted-foreground">* needed to sign{maySign ? "" : ". The doctor in charge signs it."}</span>
      </div>
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.message && <p role="status" className="text-sm text-muted-foreground">{state.message}</p>}
    </form>
  );
}
