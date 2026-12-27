"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

import { findCodes } from "../actions";
import { DIAGNOSIS_LABEL, MAX_DIAGNOSES, NOTE_FIELDS, type DiagnosisRow, type Note, type NoteField } from "../policy";

export function NoteText({ name, note, onChange, required = false }: { name: NoteField; note: Note; onChange: (note: Note) => void; required?: boolean }) {
  const { label, max } = NOTE_FIELDS[name];
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {label}{required && " (required)"}
      <Textarea value={note[name]} maxLength={max} rows={2} onChange={(e) => onChange({ ...note, [name]: e.target.value })} />
    </label>
  );
}

/** Several diagnoses in order of importance. A code is suggested from what is typed and is optional. */
export function DiagnosisRows({ rows, onChange, required = false }: { rows: DiagnosisRow[]; onChange: (rows: DiagnosisRow[]) => void; required?: boolean }) {
  // Always one empty row to type into.
  const shown = rows.length ? rows : [{ kind: "PROVISIONAL" as const, description: "", code: "" }];
  const change = (i: number, over: Partial<DiagnosisRow>) => onChange(shown.map((r, j) => (j === i ? { ...r, ...over } : r)));
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">Diagnosis{required && " (at least one)"}</legend>
      {shown.map((row, i) => (
        <div key={i} className="flex flex-wrap items-start gap-2">
          <DiagnosisInput row={row} number={i + 1} onChange={(over) => change(i, over)} />
          <select aria-label={`Kind of diagnosis ${i + 1}`} className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={row.kind} onChange={(e) => change(i, { kind: e.target.value as DiagnosisRow["kind"] })}>
            {Object.entries(DIAGNOSIS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          {i > 0 && <Button type="button" size="sm" variant="ghost" aria-label={`Move diagnosis ${i + 1} up`} onClick={() => onChange(shown.map((r, j) => (j === i - 1 ? shown[i] : j === i ? shown[i - 1] : r)))}>Up</Button>}
          {rows.length > 0 && <Button type="button" size="sm" variant="ghost" aria-label={`Remove diagnosis ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>Remove</Button>}
        </div>
      ))}
      {!!rows.length && rows.length < MAX_DIAGNOSES && (
        <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => onChange([...rows, { kind: "PROVISIONAL", description: "", code: "" }])}>Add another diagnosis</Button>
      )}
    </fieldset>
  );
}

function DiagnosisInput({ row, number, onChange }: { row: DiagnosisRow; number: number; onChange: (over: Partial<DiagnosisRow>) => void }) {
  const [hits, setHits] = useState<{ code: string; description: string }[]>([]);
  const [at, setAt] = useState(-1);
  // What the person is typing now. Choosing, leaving or Escape closes the list.
  const [asking, setAsking] = useState("");
  useEffect(() => {
    if (asking.trim().length < 2) return;
    let old = false;
    const timer = setTimeout(async () => {
      const found = await findCodes(asking);
      if (!old) { setHits(found); setAt(-1); }
    }, 250);
    return () => { old = true; clearTimeout(timer); };
  }, [asking]);
  const open = asking.trim().length >= 2 && hits.length > 0;
  const choose = (hit: { code: string; description: string }) => { onChange(hit); setAsking(""); setHits([]); };
  const list = `codes-${number}`;
  return (
    <div className="relative min-w-56 flex-1">
      <Input
        aria-label={`Diagnosis ${number}`} placeholder="Type the diagnosis" value={row.description} maxLength={200} autoComplete="off" role="combobox" aria-expanded={open} aria-controls={list}
        aria-activedescendant={open && at >= 0 ? `${list}-${at}` : undefined}
        // A changed text no longer means the code that was chosen for the old one.
        onChange={(e) => { onChange({ description: e.target.value, code: "" }); setAsking(e.target.value); }}
        onBlur={() => setAsking("")}
        onKeyDown={(e) => {
          if (!open) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt((at + (e.key === "ArrowDown" ? 1 : hits.length - 1 + (at < 0 ? 1 : 0))) % hits.length); }
          else if (e.key === "Enter" && at >= 0) { e.preventDefault(); choose(hits[at]); }
          else if (e.key === "Escape") setAsking("");
        }}
      />
      {row.code && <span className="text-xs text-muted-foreground">Code {row.code}</span>}
      {open && (
        <ul id={list} role="listbox" aria-label="Suggested codes" className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-md border bg-popover p-1 text-sm shadow-md">
          {hits.map((h, i) => (
            <li key={h.code} id={`${list}-${i}`} role="option" aria-selected={i === at} className={`cursor-pointer rounded px-2 py-1 ${i === at ? "bg-muted" : ""}`} onMouseEnter={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); choose(h); }}>
              {h.description} <span className="text-muted-foreground">{h.code}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
