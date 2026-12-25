"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";

import { findPatients, type PatientHit } from "../actions";

/** Finds a patient without putting the typed name or number in the address. */
export function PatientPicker({ path, params = {}, action = "Choose" }: {
  path: string;
  params?: Record<string, string>;
  action?: string;
}) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<PatientHit[] | null>(null);
  const [pending, start] = useTransition();
  const href = (id: string) => `${path}?${new URLSearchParams({ ...params, patient: id })}`;

  return (
    <div className="flex flex-col gap-2">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          start(async () => setHits(await findPatients(query)));
        }}
      >
        <TextField label="Find patient: Patient ID, name or mobile" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={80} className="w-72" />
        <Button type="submit" size="sm" variant="outline" disabled={pending || query.trim().length < 2}>Find</Button>
      </form>
      {hits && (
        <ul className="divide-y text-sm" aria-label="Patients found">
          {hits.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-3 py-1">
              <span className="font-mono">{p.uhid}</span>
              <span>{p.name}</span>
              <Link className="underline" href={href(p.id)}>{action} {p.uhid}</Link>
            </li>
          ))}
          {!hits.length && <li className="py-1 text-muted-foreground">No patient you can open matches.</li>}
        </ul>
      )}
    </div>
  );
}
