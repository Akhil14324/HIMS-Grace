"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";

import { search } from "../actions";
import type { Found } from "../counter";

/** Finds a prescription, bill or patient without putting what was typed in the address. */
export function PharmacyFinder() {
  const [query, setQuery] = useState(""), [found, setFound] = useState<Found[] | null>(null), [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-2">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); start(async () => setFound(await search(query))); }}>
        <TextField label="Prescription or bill number, Patient ID, mobile or name" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={80} className="w-80 max-w-full" />
        <Button type="submit" size="sm" disabled={pending || query.trim().length < 3}>Find</Button>
      </form>
      {found && (
        <ul className="divide-y text-sm" aria-label="Found">
          {found.map((f) => <li key={f.key} className="flex flex-wrap items-center gap-x-3 py-1.5"><span>{f.title}</span><span className="text-muted-foreground">{f.detail}</span><Link className="ml-auto underline" href={f.href}>{f.action}</Link></li>)}
          {!found.length && <li className="py-1 text-muted-foreground">Nothing found. A patient without a prescription from here buys as a customer.</li>}
        </ul>
      )}
    </div>
  );
}
