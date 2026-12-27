"use client";

import { useEffect, useId, useRef, useState } from "react";

import { Input } from "@/components/ui/input";

import { findItems } from "../actions";
import type { ItemHit } from "../lists";

/** Type, arrow down, Enter. The list opens in place, so nothing around it can cut it off. */
export function ItemPicker({ label, storeId, onPick, inputRef }: {
  label: string; storeId?: string; onPick: (item: ItemHit) => void; inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const id = useId();
  const [query, setQuery] = useState(""), [found, setFound] = useState<{ query: string; hits: ItemHit[] }>({ query: "", hits: [] }), [at, setAt] = useState(0);
  const own = useRef<HTMLInputElement>(null), ref = inputRef ?? own;
  const text = query.trim(), long = text.length >= 2, hits = long && found.query === text ? found.hits : [];

  useEffect(() => {
    if (!long) return;
    let current = true;
    const timer = setTimeout(async () => {
      const rows = await findItems(text, storeId);
      if (current) { setFound({ query: text, hits: rows }); setAt(0); }
    }, 200);
    return () => { current = false; clearTimeout(timer); };
  }, [text, long, storeId]);

  const pick = (item: ItemHit) => { setQuery(""); onPick(item); };
  return (
    <div className="flex w-full max-w-xl flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <Input
        id={id} ref={ref} value={query} autoComplete="off" role="combobox" aria-expanded={hits.length > 0} aria-controls={`${id}-list`} aria-activedescendant={hits.length ? `${id}-${at}` : undefined}
        placeholder="Name, generic name or code" maxLength={60} onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); if (hits[at]) pick(hits[at]); }
          else if (e.key === "ArrowDown") { e.preventDefault(); setAt(Math.min(at + 1, hits.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setAt(Math.max(at - 1, 0)); }
          else if (e.key === "Escape") setQuery("");
        }}
      />
      {long && (
        <ul id={`${id}-list`} role="listbox" aria-label={label} className="rounded-md border text-sm">
          {hits.map((h, i) => (
            <li
              key={h.id} id={`${id}-${i}`} role="option" aria-selected={i === at} onMouseDown={(e) => { e.preventDefault(); pick(h); }}
              className={`flex cursor-pointer flex-wrap items-baseline gap-x-2 px-2 py-1 ${i === at ? "bg-accent" : ""}`}
            >
              <span>{h.name}</span><span className="text-xs text-muted-foreground">{h.detail}</span>
              {h.available !== null && <span className={`ml-auto text-xs ${h.available > 0 ? "" : "text-destructive"}`}>{h.available > 0 ? `${h.available} ${h.unit} here` : "None here"}</span>}
            </li>
          ))}
          {!hits.length && <li className="px-2 py-1 text-muted-foreground">{found.query === text ? "No item matches." : "Searching…"}</li>}
        </ul>
      )}
    </div>
  );
}
