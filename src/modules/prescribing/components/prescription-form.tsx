"use client";

import { startTransition, useActionState, useState } from "react";

import { TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";

import { issue } from "../actions";
import { unanswered, type MedicineLine, type Warning } from "../policy";
import type { PrescribingPlace } from "../service";
import { MedicineRows, type MedicineChoices } from "./medicine-rows";

/** Writes and issues a prescription in one step: a new one, or one in place of `replaces`. */
export function PrescriptionForm({ place, path, choices, initial = [], version = 0, replaces }: {
  place: PrescribingPlace;
  /** The page to refresh afterwards. */
  path: string;
  choices: MedicineChoices;
  initial?: MedicineLine[];
  /** Of the open draft, if there is one. */
  version?: number;
  replaces?: string;
}) {
  const [lines, setLines] = useState(initial);
  const [warnings, setWarnings] = useState<Warning[]>([]);
  const [state, run, pending] = useActionState(issue, {});
  const open = unanswered(lines, warnings).length;
  return (
    <form className="flex flex-col gap-3" onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      form.set("lines", JSON.stringify(lines));
      startTransition(() => run(form));
    }}>
      {Object.entries({ ...place, path, version, replaces: replaces ?? "" }).map(([name, value]) => <input key={name} type="hidden" name={name} value={String(value)} />)}
      <MedicineRows place={place} value={lines} onChange={setLines} choices={choices} warnings={warnings} onWarnings={setWarnings} replacing={replaces} />
      {replaces && <TextField label="Reason for the change" name="reason" required maxLength={300} className="w-96 max-w-full" />}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={pending || !lines.length || open > 0}>{replaces ? "Issue the corrected prescription" : "Issue prescription"}</Button>
        {open > 0 && <span className="text-sm text-muted-foreground">Answer the warnings first.</span>}
      </div>
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.message && <p role="status" className="text-sm text-muted-foreground">{state.message}</p>}
    </form>
  );
}
