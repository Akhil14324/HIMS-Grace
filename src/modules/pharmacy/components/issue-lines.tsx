"use client";

import { useRef, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BatchSelect } from "@/modules/stores/components/batch-select";
import { ItemPicker } from "@/modules/stores/components/item-picker";
import { share } from "@/modules/stores/policy";

import { itemForSale } from "../actions";
import type { SaleItem } from "../counter";

interface Asked { lineId: string; itemId: string; name: string; unit: string; left: number; item: SaleItem | null }

/** The batches given for each line of a ward's request, with another medicine where one is short. */
export function IssueLines({ storeId, lines, checkers, secondCheck }: { storeId: string; lines: Asked[]; checkers: { id: string; name: string }[]; secondCheck: boolean }) {
  const [rows, setRows] = useState(() => lines.flatMap((l) => (l.item ? share(l.item.batches, l.left).map((p) => ({ line: l, item: l.item!, batchId: p.batch.batchId, quantity: p.quantity })) : [])).map((r, key) => ({ ...r, key })));
  const next = useRef(rows.length), [choosing, setChoosing] = useState<string | null>(null), [note, setNote] = useState("");
  async function instead(line: Asked, itemId: string) {
    const item = await itemForSale(storeId, itemId);
    setChoosing(null);
    if (!item?.batches.length) return setNote("None of that can be given from this store.");
    setNote("");
    setRows((all) => [...all, { key: next.current++, line, item, batchId: item.batches[0].batchId, quantity: Math.min(line.left, item.batches[0].quantity) }]);
  }
  return (
    <div className="flex w-full flex-col gap-2">
      {lines.map((l) => {
        const mine = rows.filter((r) => r.line.lineId === l.lineId);
        return (
          <section key={l.lineId} aria-label={l.name} className="rounded-lg border px-3 py-2">
            <p><span className="font-medium">{l.name}</span> <span className="text-muted-foreground">{l.left} {l.unit} to give</span></p>
            {mine.map((r) => (
              <div key={r.key} className="flex flex-wrap items-center gap-2 py-1">
                <input type="hidden" name="lineId" value={l.lineId} />
                {r.item.id !== l.itemId && <span>{r.item.name}</span>}{r.item.highRisk && <Badge variant="destructive">High risk</Badge>}
                <BatchSelect name="batchId" label={`Batch of ${r.item.name}`} batches={r.item.batches} defaultValue={r.batchId} />
                <Input name="quantity" aria-label={`Quantity of ${r.item.name}`} inputMode="decimal" defaultValue={r.quantity} className="w-20 text-right" />
                {r.item.id !== l.itemId ? <Input name="substituteReason" aria-label={`Why ${r.item.name} is given instead`} placeholder="Why this instead?" required maxLength={200} className="w-60" /> : <input type="hidden" name="substituteReason" value="" />}
                {r.item.highRisk && secondCheck ? <select name="checkedById" aria-label={`Who checked ${r.item.name}`} required defaultValue="" className="h-8 rounded-md border border-input bg-background px-1 text-sm"><option value="">Checked by another pharmacist…</option>{checkers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select> : <input type="hidden" name="checkedById" value="" />}
                <Button type="button" size="sm" variant="ghost" onClick={() => setRows((all) => all.filter((x) => x !== r))}>Remove</Button>
              </div>
            ))}
            {!mine.length && <p className="text-muted-foreground">Nothing given now.</p>}
            <Button type="button" size="sm" variant="ghost" onClick={() => setChoosing(choosing === l.lineId ? null : l.lineId)}>Give another medicine</Button>
            {choosing === l.lineId && <ItemPicker label={`Instead of ${l.name}`} storeId={storeId} onPick={(i) => instead(l, i.id)} />}
          </section>
        );
      })}
      {note && <p role="alert" className="text-destructive">{note}</p>}
    </div>
  );
}
