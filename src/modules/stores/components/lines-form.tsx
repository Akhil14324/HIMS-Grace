"use client";

import { startTransition, useActionState, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionState } from "@/modules/access/action";

import { findBatches } from "../actions";
import type { ItemHit } from "../lists";
import { expiryText } from "../policy";
import type { BatchChoice } from "../views";
import { ItemPicker } from "./item-picker";

export interface Column { name: string; label: string; width?: string; number?: boolean; placeholder?: string; optional?: boolean; from?: "taxPercent" | "price" | "mrp"; start?: string }
export interface Line { key: number; itemId: string; name: string; unit: string; batches?: BatchChoice[]; values: Record<string, string> }

const value = (line: Line, name: string) => Number(line.values[name]) || 0;
const TOTALS = {
  order: (l: Line) => value(l, "quantity") * value(l, "price"),
  receipt: (l: Line) => value(l, "quantity") * value(l, "price") * (1 - value(l, "discount") / 100) * (1 + value(l, "tax") / 100),
};

/**
 * One form for many lines, made for the keyboard: choose an item, Tab through its boxes, and Enter
 * goes back to choosing. What was typed stays when the save is refused.
 */
export function LinesForm({ action, submit, draft, hidden, columns, initial = [], storeId, batches, total, children }: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  submit: string;
  /** A second button that saves without sending. */
  draft?: string;
  hidden?: Record<string, string | number>;
  columns: Column[];
  initial?: Omit<Line, "key">[];
  /** Shows what this store holds of each item. */
  storeId?: string;
  /** Lines name a batch of the store: only usable ones, or all. */
  batches?: "usable" | "all";
  total?: keyof typeof TOTALS;
  children?: React.ReactNode;
}) {
  const [state, run, pending] = useActionState(action, {});
  const [lines, setLines] = useState<Line[]>(() => initial.map((l, key) => ({ ...l, key })));
  const next = useRef(initial.length), picker = useRef<HTMLInputElement>(null), table = useRef<HTMLTableSectionElement>(null);
  const set = (key: number, name: string, typed: string) => setLines((all) => all.map((l) => (l.key === key ? { ...l, values: { ...l.values, [name]: typed } } : l)));

  async function add(item: ItemHit) {
    const found = batches && storeId ? await findBatches(storeId, item.id, batches === "all") : undefined;
    const key = next.current++;
    const values = Object.fromEntries(columns.map((c) => [c.name, c.from && item[c.from] !== null ? String(item[c.from]) : c.start ?? ""]));
    setLines((all) => [...all, { key, itemId: item.id, name: item.name, unit: item.unit, batches: found, values: found ? { ...values, batchId: found[0]?.batchId ?? "" } : values }]);
    requestAnimationFrame(() => table.current?.querySelector<HTMLElement>(`tr[data-line="${key}"] :is(input, select)`)?.focus());
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
        data.set("lines", JSON.stringify(lines.map((l) => ({ itemId: l.itemId, ...l.values }))));
        startTransition(() => run(data));
      }}
    >
      {Object.entries(hidden ?? {}).map(([name, v]) => <input key={name} type="hidden" name={name} value={v} />)}
      {children && <div className="flex flex-wrap items-end gap-3">{children}</div>}
      <ItemPicker label="Add an item" storeId={storeId} onPick={add} inputRef={picker} />
      {lines.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" aria-label="Items">
            <thead>
              <tr className="border-b text-left">
                <th className="p-1 font-medium">Item</th>{batches && <th className="p-1 font-medium">Batch</th>}
                {columns.map((c) => <th key={c.name} className="p-1 font-medium whitespace-nowrap">{c.label}</th>)}
                {total && <th className="p-1 text-right font-medium">Total ₹</th>}<th />
              </tr>
            </thead>
            <tbody ref={table} onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "BUTTON") { e.preventDefault(); picker.current?.focus(); } }}>
              {lines.map((l) => (
                <tr key={l.key} data-line={l.key} className="border-b align-middle">
                  <td className="min-w-36 p-1">{l.name} <span className="text-xs text-muted-foreground">{l.unit}</span></td>
                  {batches && (
                    <td className="p-1">
                      {l.batches?.length ? (
                        <select aria-label={`Batch of ${l.name}`} className="h-8 rounded-md border border-input bg-background px-1" value={l.values.batchId} onChange={(e) => set(l.key, "batchId", e.target.value)}>
                          {l.batches.map((b) => <option key={b.batchId} value={b.batchId}>{`${b.batchNumber} · ${expiryText(b.expiry)} · ${b.quantity} here${b.usable ? "" : " · not for use"}`}</option>)}
                        </select>
                      ) : <span className="text-destructive">None in this store</span>}
                    </td>
                  )}
                  {columns.map((c) => (
                    <td key={c.name} className="p-1">
                      <Input
                        aria-label={`${c.label}, ${l.name}`} value={l.values[c.name] ?? ""} onChange={(e) => set(l.key, c.name, e.target.value)} autoComplete="off" placeholder={c.placeholder} required={!c.optional}
                        inputMode={c.number ? "decimal" : undefined} maxLength={40} className={`${c.width ?? "w-20"} ${c.number ? "text-right" : ""}`}
                      />
                    </td>
                  ))}
                  {total && <td className="p-1 text-right tabular-nums">{TOTALS[total](l).toFixed(2)}</td>}
                  <td className="p-1"><Button type="button" size="sm" variant="ghost" aria-label={`Remove ${l.name}`} onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))}>Remove</Button></td>
                </tr>
              ))}
            </tbody>
            {total && <tfoot><tr><td className="p-1 font-medium" colSpan={columns.length + (batches ? 2 : 1)}>Total</td><td className="p-1 text-right font-medium tabular-nums">{lines.reduce((t, l) => t + TOTALS[total](l), 0).toFixed(2)}</td><td /></tr></tfoot>}
          </table>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={pending || !lines.length}>{submit}</Button>
        {draft && <Button type="submit" size="sm" variant="outline" name="step" value="draft" disabled={pending || !lines.length}>{draft}</Button>}
        {!lines.length && <span className="text-sm text-muted-foreground">Add at least one item.</span>}
      </div>
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      {state.message && <p role="status" className="text-sm text-muted-foreground">{state.message}</p>}
    </form>
  );
}
