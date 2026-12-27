"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";

import type { Hit } from "../service";

/** Finds an order without putting the typed name or number in the address. */
export function OrderFinder({ find, path, label }: { find: (query: string) => Promise<Hit[]>; path: string; label: string }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-2">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        start(async () => setHits(await find(query)));
      }}>
        <TextField label={label} value={query} onChange={(e) => setQuery(e.target.value)} maxLength={80} className="w-72 max-w-full" />
        <Button type="submit" size="sm" variant="outline" disabled={pending || query.trim().length < 2}>Find</Button>
      </form>
      {hits && (
        <ul className="divide-y text-sm" aria-label="Orders found">
          {hits.map((h) => (
            <li key={h.requestId} className="flex flex-wrap gap-x-3 py-1">
              <Link className="font-medium underline" href={`${path}/${h.requestId}`}>{h.title}</Link><span className="text-muted-foreground">{h.detail}</span>
            </li>
          ))}
          {!hits.length && <li className="py-1 text-muted-foreground">No order of your department matches.</li>}
        </ul>
      )}
    </div>
  );
}
