"use client";

import { startTransition, useActionState, useRef, useState } from "react";

import { SelectField, TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";

import { importFile, type ImportState } from "../actions";

interface Kind {
  id: string;
  label: string;
  needsList: boolean;
  help: string;
  columns: string;
}

export function ImportForm({ kinds, lists }: { kinds: Kind[]; lists: { id: string; name: string }[] }) {
  const [state, run, pending] = useActionState<ImportState, FormData>(importFile, {});
  const [kindId, setKind] = useState(kinds[0].id);
  // What was checked: any change afterwards needs a new check before saving.
  const [checked, setChecked] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const kind = kinds.find((k) => k.id === kindId)!;
  const send = (save: boolean) => {
    if (!form.current?.reportValidity()) return;
    const data = new FormData(form.current);
    data.set("save", save ? "yes" : "no");
    setChecked(!save);
    startTransition(() => run(data));
  };
  const result = state.result;
  const ready = checked && !pending && !!result && !result.problems.length && result.saved === undefined;

  return (
    <form ref={form} className="flex flex-col gap-4 text-sm" onChange={() => setChecked(false)} onSubmit={(e) => { e.preventDefault(); send(false); }}>
      <div className="flex flex-wrap items-end gap-3">
        <SelectField label="The file holds" name="kind" value={kindId} onChange={(e) => setKind(e.target.value)}>{kinds.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</SelectField>
        {kind.needsList && (
          <>
            <SelectField label="Price list" name="listId">{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</SelectField>
            <TextField label="From (empty means now)" name="from" type="date" />
          </>
        )}
        <TextField label="CSV file" name="file" type="file" accept=".csv,text/csv" required className="w-72 max-w-full" />
      </div>
      <p className="text-muted-foreground">Columns: {kind.columns}. {kind.help} <a className="underline" href={`/administration/import/template?kind=${kind.id}`}>Download an example file</a></p>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="outline" disabled={pending}>Check the file</Button>
        <Button type="button" disabled={!ready} onClick={() => send(true)}>Save all</Button>
      </div>
      {pending && <p role="status">Reading the file…</p>}
      {!pending && state.error && <p role="alert" className="text-destructive">{state.error}</p>}
      {!pending && result && (result.saved !== undefined
        ? <p role="status">Saved. {result.saved} of {result.rows} rows changed something; the others were already right.</p>
        : result.problems.length ? (
          <div role="alert">
            <p className="font-medium text-destructive">Nothing was saved. {result.problems.length} {result.problems.length === 1 ? "problem" : "problems"} to put right in the file:</p>
            <ul className="mt-1 max-h-96 divide-y overflow-y-auto" aria-label="Problems">{result.problems.slice(0, 200).map((p, i) => <li key={i} className="py-1">Line {p.line}: {p.message}</li>)}</ul>
          </div>
        ) : checked && <p role="status">{result.rows} rows are right. Nothing is saved yet: press Save all.</p>)}
    </form>
  );
}
