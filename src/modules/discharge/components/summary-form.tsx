"use client";

import { startTransition, useActionState, useState } from "react";

import { SelectField, TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AreaField } from "@/modules/nursing/components/parts";
import { MedicineRows, type MedicineChoices } from "@/modules/prescribing/components/medicine-rows";
import type { Warning } from "@/modules/prescribing/policy";

import { saveSummary } from "../actions";
import { DECISION_LABEL, NOT_AFTER_DEATH, OUTCOME_LABEL, SUMMARY_FIELDS, type Decision } from "../policy";
import type { Report, SummaryContent } from "../summary";

/** The whole summary on one page. What was typed stays when something is refused. */
export function SummaryForm({ admissionId, initial, reports, choices, version, correcting, gone, reason }: {
  admissionId: string;
  initial: SummaryContent;
  reports: Report[];
  choices: MedicineChoices;
  version: number;
  correcting: boolean;
  /** The patient has left. */
  gone: boolean;
  reason: string;
}) {
  const [content, setContent] = useState(initial);
  const [warnings, setWarnings] = useState<Warning[]>([]);
  const [state, run, pending] = useActionState(saveSummary, {});
  const set = (part: Partial<SummaryContent>) => setContent((c) => ({ ...c, ...part }));
  const died = content.outcome === "DIED";
  const field = (f: (typeof SUMMARY_FIELDS)[number]) => {
    const props = { label: `${f.label}${"required" in f && !(died && NOT_AFTER_DEATH.includes(f.name)) ? " *" : ""}`, value: content.fields[f.name] ?? "", onChange: (e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => set({ fields: { ...content.fields, [f.name]: e.target.value } }) };
    return f.kind === "area" ? <AreaField key={f.name} {...props} /> : <TextField key={f.name} {...props} maxLength={300} className="w-96 max-w-full" />;
  };
  const part = (...names: string[]) => SUMMARY_FIELDS.filter((f) => names.includes(f.name)).map(field);
  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData();
      const typed = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
      for (const [name, value] of Object.entries({ id: admissionId, version: String(version), content: JSON.stringify(content), sign: String(typed.get("sign") ?? ""), reason: String(typed.get("reason") ?? "") })) data.set(name, value);
      startTransition(() => run(data));
    }}>
      <Card><CardHeader><CardTitle>Why the patient came, and what was found</CardTitle></CardHeader><CardContent className="flex flex-col gap-3">
        {part("reason", "history")}
        {!!reports.length && (
          <fieldset className="flex flex-col gap-1 text-sm"><legend className="font-medium">Reports to include</legend>
            {reports.map((r) => (
              <label key={r.id} className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={content.results.some((x) => x.id === r.id)} onChange={(e) => set({ results: e.target.checked ? [...content.results, r] : content.results.filter((x) => x.id !== r.id) })} />
                <span><span className="font-medium">{r.title}</span>, {r.day}: {r.text}</span></label>
            ))}
          </fieldset>
        )}
        {!!content.awaited?.length && <p className="text-sm">Reports still to come, named on the summary: <span className="font-medium">{content.awaited.join(", ")}</span></p>}
        {part("findings", "diagnosis", "icdCode", "procedures")}
        {!!content.implants?.length && <div className="text-sm"><p className="font-medium">Implants, from the signed theatre note</p><ul>{content.implants.map((i) => <li key={i}>{i}</li>)}</ul></div>}
      </CardContent></Card>
      <Card><CardHeader><CardTitle>Treatment, and how the patient leaves</CardTitle></CardHeader><CardContent className="flex flex-col gap-3">
        {part("course", "treatment", "condition")}
        <SelectField label="How the patient leaves *" value={content.outcome} onChange={(e) => set({ outcome: e.target.value })}><option value="">Choose…</option>{Object.entries(OUTCOME_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
        {died && (
          <div className="flex flex-wrap items-end gap-3">
            <TextField label="Cause of death *" value={content.causeOfDeath} onChange={(e) => set({ causeOfDeath: e.target.value })} maxLength={500} className="w-96 max-w-full" />
            <TextField label="Time of death *" type="datetime-local" value={content.diedAt} onChange={(e) => set({ diedAt: e.target.value })} className="w-52" />
          </div>
        )}
      </CardContent></Card>
      {!died && (
        <Card><CardHeader><CardTitle>Medicines</CardTitle></CardHeader><CardContent className="flex flex-col gap-4 text-sm">
          <fieldset className="flex flex-col gap-2"><legend className="font-medium">Taken before admission</legend>
            {!content.earlier.length && <p className="text-muted-foreground">None on the patient&apos;s record.</p>}
            {content.earlier.map((m, i) => {
              const change = (p: Partial<typeof m>) => set({ earlier: content.earlier.map((x, j) => (j === i ? { ...x, ...p } : x)) });
              return (
                <div key={i} className="flex flex-wrap items-end gap-2">
                  <TextField label="Medicine and dose" value={m.name} onChange={(e) => change({ name: e.target.value })} maxLength={300} className="w-64 max-w-full" />
                  <SelectField label="From now on" value={m.decision} onChange={(e) => change({ decision: e.target.value as Decision })}><option value="">Choose…</option>{Object.entries(DECISION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
                  <TextField label="What changes, or why" value={m.note} onChange={(e) => change({ note: e.target.value })} maxLength={300} className="w-64 max-w-full" />
                  <Button type="button" size="sm" variant="ghost" onClick={() => set({ earlier: content.earlier.filter((_, j) => j !== i) })}>Remove</Button>
                </div>
              );
            })}
            <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => set({ earlier: [...content.earlier, { name: "", decision: "", note: "" }] })}>Add a medicine taken before</Button>
          </fieldset>
          <fieldset className="flex flex-col gap-2"><legend className="font-medium">To take home</legend>
            <label className="flex items-center gap-2"><input type="checkbox" checked={content.noMedicines} onChange={(e) => set({ noMedicines: e.target.checked, ...(e.target.checked ? { takeHome: [] } : {}) })} /> No medicines to take home</label>
            {!content.noMedicines && <MedicineRows place={{ admissionId, takeHome: true }} value={content.takeHome} onChange={(takeHome) => set({ takeHome })} choices={choices} warnings={warnings} onWarnings={setWarnings} />}
            <p className="text-muted-foreground">Signing issues these as a prescription for the pharmacy.</p>
          </fieldset>
        </CardContent></Card>
      )}
      <Card><CardHeader><CardTitle>{died ? "Other" : "Advice"}</CardTitle></CardHeader><CardContent className="flex flex-col gap-3">
        {died ? part("delivery") : <>{part("advice", "diet", "review")}<TextField label="Day to come back" type="date" value={content.reviewOn ?? ""} disabled={gone} onChange={(e) => set({ reviewOn: e.target.value })} className="w-40" /><p className="text-sm text-muted-foreground">{gone ? "The patient has left. Reception changes the appointment." : "Reception finds this day among the check-ups to book."}</p>{part("urgentHelp", "delivery")}</>}
        {correcting && <TextField label="Reason for the correction *" name="reason" required defaultValue={reason} maxLength={300} className="w-96 max-w-full" />}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" variant="outline" disabled={pending}>Save draft</Button>
          <Button type="submit" size="sm" name="sign" value="1" disabled={pending}>Sign summary</Button>
          <span className="text-xs text-muted-foreground">* needed to sign. After signing it can only be corrected with a reason.</span>
        </div>
        {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
        {state.message && <p role="status" className="text-sm text-muted-foreground">{state.message}</p>}
      </CardContent></Card>
    </form>
  );
}
