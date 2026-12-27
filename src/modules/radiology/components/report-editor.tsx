"use client";

import { startTransition, useActionState, useRef } from "react";

import { SelectField, TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

import { saveReport } from "../actions";
import type { Template } from "../policy";

const PARTS = [["history", "Clinical history", 2], ["technique", "Technique", 2], ["findings", "Findings", 10], ["impression", "Impression", 3]] as const;

/** The report as it is typed. A template fills the technique, findings and impression; nothing is saved until a button is pressed. */
export function ReportEditor({ id, version, start, templates, correcting, reason }: {
  id: string;
  version: number;
  start: { history: string; technique: string; findings: string; impression: string; urgent: boolean };
  templates: Template[];
  correcting: boolean;
  reason: string;
}) {
  const [state, run, pending] = useActionState(saveReport, {});
  const form = useRef<HTMLFormElement>(null);
  const field = (name: string) => form.current!.elements.namedItem(name) as HTMLTextAreaElement;
  const use = (name: string) => {
    const template = templates.find((t) => t.name === name);
    if (!template) return;
    const typed = ["technique", "findings", "impression"].some((f) => field(f).value.trim());
    if (typed && !window.confirm("Replace the technique, findings and impression with this template?")) return;
    for (const part of ["technique", "findings", "impression"] as const) field(part).value = template[part];
  };
  return (
    <form
      ref={form} className="flex flex-col gap-3"
      onSubmit={(event) => {
        // Not `action`: that would clear what was typed.
        event.preventDefault();
        const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
        startTransition(() => run(data));
      }}
    >
      <input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={version} />
      <SelectField label="Start from a template" defaultValue="" onChange={(e) => { use(e.target.value); e.target.value = ""; }}>
        <option value="">Choose…</option>
        {templates.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
      </SelectField>
      {correcting && <TextField label="Reason for the correction" name="reason" required maxLength={300} defaultValue={reason} className="w-72 sm:w-96" />}
      {PARTS.map(([name, label, rows]) => (
        <label key={name} className="flex flex-col gap-1 text-sm font-medium">{label}
          <Textarea name={name} rows={rows} defaultValue={start[name]} className={`font-normal ${name === "findings" ? "min-h-56" : ""}`} />
        </label>
      ))}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="urgent" defaultChecked={start.urgent} /> Urgent finding: the doctor must be told before signing</label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="outline" name="then" value="save" disabled={pending}>Save draft</Button>
        <Button type="submit" size="sm" name="then" value="sign" disabled={pending}>Save and sign</Button>
      </div>
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.message && <p role="status" className="text-sm text-muted-foreground">{state.message}</p>}
    </form>
  );
}
