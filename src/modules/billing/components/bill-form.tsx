"use client";

import { startTransition, useActionState, useState } from "react";

import { Button } from "@/components/ui/button";

import { billNow } from "../actions";
import { TenderFields } from "./tender-fields";

export interface UnbilledLine {
  id: string;
  text: string;
  /** Paise, so that adding up in the browser stays exact. The server works it out again. */
  paise: number;
  concession: boolean;
}

const money = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** What is not billed yet, ticked to be billed and paid now. `before` is owed already, or held if below zero. */
export function BillForm({ accountId, requestKey, lines, before }: { accountId: string; requestKey: string; lines: UnbilledLine[]; before: number }) {
  const [state, run, pending] = useActionState(billNow, {});
  const [off, setOff] = useState<Set<string>>(new Set());
  const toPay = Math.max(0, before + lines.filter((l) => l.concession || !off.has(l.id)).reduce((t, l) => t + l.paise, 0));
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => run(data));
      }}
    >
      <input type="hidden" name="accountId" value={accountId} />
      <input type="hidden" name="requestKey" value={requestKey} />
      <ul className="max-h-96 divide-y overflow-y-auto text-sm" aria-label="Not billed yet">
        {lines.map((l) => (
          <li key={l.id}>
            <label className="flex items-center gap-3 py-1.5">
              <input
                type="checkbox" name="chargeId" value={l.id} checked={l.concession || !off.has(l.id)} disabled={l.concession}
                onChange={(e) => { const next = new Set(off); if (e.target.checked) next.delete(l.id); else next.add(l.id); setOff(next); }}
              />
              <span className="min-w-0 flex-1">{l.text}</span>
              <span className="tabular-nums">{money(l.paise)}</span>
            </label>
          </li>
        ))}
      </ul>
      <p className="text-sm">
        {before !== 0 && <span className="text-muted-foreground">{before > 0 ? `Includes ${money(before)} owed on earlier bills. ` : `${money(-before)} already held is used. `}</span>}
        <span className="font-semibold">To pay {money(toPay)}</span>
      </p>
      <TenderFields amount={toPay ? (toPay / 100).toFixed(2) : ""} />
      {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
      <div><Button type="submit" disabled={pending}>Bill, take payment and print</Button></div>
    </form>
  );
}
