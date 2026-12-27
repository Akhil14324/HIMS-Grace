"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { dateTimeIn } from "@/modules/appointments/policy";

import { earlierVitals } from "../actions";

/** Loaded only when asked for. */
export function EarlierVitals({ patientId, zone }: { patientId: string; zone: string }) {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof earlierVitals>> | null>(null);
  const [pending, start] = useTransition();
  if (!rows) {
    return <Button type="button" size="sm" variant="outline" className="self-start" disabled={pending} onClick={() => start(async () => setRows(await earlierVitals(patientId)))}>Earlier readings</Button>;
  }
  return (
    <div>
      <ul className="max-h-56 divide-y overflow-y-auto" aria-label="Earlier readings">
        {rows.map((r) => (
          <li key={r.id} className="py-1">
            <span className="text-muted-foreground">{dateTimeIn(new Date(r.at), zone)} · {r.by}</span>
            <span className={`block ${r.error ? "line-through" : ""}`}>{r.text}{r.note && ` · ${r.note}`}</span>
            {r.error && <span className="block">Entered in error: {r.error}</span>}
          </li>
        ))}
        {!rows.length && <li className="py-1 text-muted-foreground">No readings yet.</li>}
      </ul>
      <Button type="button" size="sm" variant="ghost" onClick={() => setRows(null)}>Hide</Button>
    </div>
  );
}
