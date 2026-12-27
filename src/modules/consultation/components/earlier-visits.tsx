"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";

import { openEarlier, type EarlierNote } from "../actions";
import { dayText, NOTE_FIELDS, NOTE_KEYS } from "../policy";

/** Dates and diagnoses; one visit opens here, read only, while the note stays as it is. */
export function EarlierVisits({ rows }: { rows: { id: string; day: string; department: string; doctor: string | null; diagnoses: string[] }[] }) {
  const [open, setOpen] = useState<{ id: string; note: EarlierNote | null } | null>(null);
  const [pending, start] = useTransition();
  if (!rows.length) return <p className="text-sm text-muted-foreground">No earlier visit you can open.</p>;
  return (
    <ul className="divide-y text-sm" aria-label="Earlier visits">
      {rows.map((r) => (
        <li key={r.id} className="py-2">
          <button type="button" className="w-full text-left hover:underline" aria-expanded={open?.id === r.id} disabled={pending}
            onClick={() => (open?.id === r.id ? setOpen(null) : start(async () => setOpen({ id: r.id, note: await openEarlier(r.id) })))}>
            <span className="font-medium">{dayText(r.day)}</span> · {r.department}
            <span className="block text-muted-foreground">{r.diagnoses.join(", ") || "No diagnosis recorded"}{r.doctor && ` · ${r.doctor}`}</span>
          </button>
          {open?.id === r.id && (
            <div className="mt-2 flex flex-col gap-2 rounded-md bg-muted/50 p-2">
              {open.note?.note ? NOTE_KEYS.filter((k) => open.note!.note![k]).map((k) => (
                <div key={k}><p className="font-medium">{NOTE_FIELDS[k].label}</p><p className="whitespace-pre-wrap">{open.note!.note![k]}</p></div>
              )) : <p>No signed note.</p>}
              {open.note?.vitals && <p><span className="font-medium">Vitals:</span> {open.note.vitals}</p>}
              {!!open.note?.medicines.length && (
                <div><p className="font-medium">Medicines</p><ul className="list-inside list-disc">{open.note.medicines.map((m) => <li key={m.id}>{m.text}{m.stopped && " (stopped)"}</li>)}</ul></div>
              )}
              <Button type="button" size="sm" variant="ghost" className="self-start" onClick={() => setOpen(null)}>Close</Button>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
