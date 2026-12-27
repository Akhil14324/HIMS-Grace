"use client";

import { useEffect, useState, useTransition } from "react";

import { SelectField, TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";

import { findTests, sendOrders, type OrderState, type TestHit } from "../actions";
import { ORDER_GROUPS, PRIORITIES } from "../policy";

/** Finds tests and services, collects several, and sends them together. For any encounter. */
export function OrderForm({ encounterId, requestKey, doctors }: {
  encounterId: string;
  requestKey: string;
  /** For someone who enters what a doctor ordered; null when they order themselves. */
  doctors: { id: string; name: string }[] | null;
}) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [hits, setHits] = useState<TestHit[] | null>(null);
  const [chosen, setChosen] = useState<(TestHit & { quantity: string })[]>([]);
  const [key, setKey] = useState(requestKey);
  const [state, setState] = useState<OrderState>({});
  const [pending, start] = useTransition();
  const typed = query.trim();
  const asking = typed.length >= 2 || !!group;
  useEffect(() => {
    if (!asking) return;
    let old = false;
    const timer = setTimeout(async () => {
      const found = await findTests({ encounterId, query: typed, group });
      if (!old) setHits(found);
    }, 200);
    return () => { old = true; clearTimeout(timer); };
  }, [asking, typed, group, encounterId]);
  const shown = asking ? hits?.filter((h) => !chosen.some((c) => c.id === h.id)) : undefined;
  const add = (hit: TestHit) => { setChosen([...chosen, { ...hit, quantity: "1" }]); setQuery(""); };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <TextField
          label="Find a test or service" value={query} maxLength={80} className="w-72 max-w-full" placeholder="At least 2 letters" onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (shown?.[0]) add(shown[0]); } }}
        />
        <SelectField label="Kind" value={group} onChange={(e) => setGroup(e.target.value)}>
          <option value="">All kinds</option>
          {Object.entries(ORDER_GROUPS).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
        </SelectField>
      </div>
      {shown && (
        <ul className="flex max-h-56 flex-col divide-y overflow-y-auto rounded-md border text-sm" aria-label="Tests found">
          {shown.map((h) => (
            <li key={h.id}>
              <button type="button" className="flex w-full flex-wrap items-center gap-x-3 px-2 py-1.5 text-left hover:bg-muted focus-visible:bg-muted" onClick={() => add(h)} aria-label={`Add ${h.name}`}>
                <span className="font-medium">{h.name}</span><span className="text-muted-foreground">{ORDER_GROUPS[h.group].label}</span>
                {h.price && <span className="ml-auto">{h.price}</span>}
              </button>
            </li>
          ))}
          {!shown.length && <li className="px-2 py-1.5 text-muted-foreground">Nothing else matches.</li>}
        </ul>
      )}
      {!!chosen.length && (
        <form className="flex flex-col gap-3 rounded-md border p-3" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          form.set("items", JSON.stringify(chosen.map((c) => ({ serviceId: c.id, quantity: c.quantity }))));
          start(async () => {
            const result = await sendOrders(form);
            setState(result);
            if (!result.nextKey) return;
            setKey(result.nextKey);
            setChosen([]);
          });
        }}>
          <input type="hidden" name="encounterId" value={encounterId} />
          <input type="hidden" name="key" value={key} />
          <ul className="divide-y text-sm" aria-label="Tests to send">
            {chosen.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 py-1">
                <span className="font-medium">{c.name}</span>{c.price && <span className="text-muted-foreground">{c.price}</span>}
                <label className="ml-auto flex items-center gap-1 text-xs">Quantity
                  <input className="h-8 w-16 rounded-md border border-input bg-background px-2 text-sm" inputMode="decimal" value={c.quantity} maxLength={6} onChange={(e) => setChosen(chosen.map((o) => (o.id === c.id ? { ...o, quantity: e.target.value } : o)))} />
                </label>
                <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${c.name}`} onClick={() => setChosen(chosen.filter((o) => o.id !== c.id))}>Remove</Button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-end gap-2">
            <SelectField label="Priority" name="priority" defaultValue={chosen[0].priority}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{p.charAt(0) + p.slice(1).toLowerCase()}</option>)}
            </SelectField>
            <TextField label={chosen.some((c) => c.group === "SCAN") ? "Reason, or question for the department" : "Reason (optional)"} name="note" maxLength={300} className="w-72 max-w-full" />
            {doctors && (
              <SelectField label="Ordered by doctor" name="orderedById" required defaultValue="">
                <option value="" disabled>Choose…</option>
                {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </SelectField>
            )}
            <Button type="submit" size="sm" disabled={pending}>{chosen.length === 1 ? "Request service" : `Request ${chosen.length} services`}</Button>
          </div>
          {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
          {state.repeated && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="repeatAnyway" /> Send it again anyway</label>}
          {state.caution && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="cautionSeen" /> I have considered this warning, and the scan is still needed</label>}
        </form>
      )}
      {state.message && <p role="status" className="text-sm text-muted-foreground">{state.message}</p>}
    </div>
  );
}
