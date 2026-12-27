"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";

import { search } from "../actions";
import type { Hit } from "../views";

/** Finds an account without putting the typed name or number in the address. */
export function BillingFinder() {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-2">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          start(async () => setHits(await search(query)));
        }}
      >
        <TextField label="Patient ID, name, mobile, or a bill, receipt or account number" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={80} className="w-80 max-w-full" />
        <Button type="submit" size="sm" variant="outline" disabled={pending || query.trim().length < 2}>Find</Button>
      </form>
      {hits && (
        <ul className="divide-y text-sm" aria-label="Found">
          {hits.map((h) => (
            <li key={h.href} className="flex flex-wrap items-center gap-x-3 py-1.5">
              <Link className="underline" href={h.href}>{h.label}</Link><span className="text-muted-foreground">{h.note}</span>
            </li>
          ))}
          {!hits.length && <li className="py-1 text-muted-foreground">Nothing you can open matches.</li>}
        </ul>
      )}
    </div>
  );
}
