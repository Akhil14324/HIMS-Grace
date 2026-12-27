"use client";

import { startTransition, useActionState, useRef, useState } from "react";

import { TextField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TenderFields } from "@/modules/billing/components/tender-fields";
import { BatchSelect } from "@/modules/stores/components/batch-select";
import { ItemPicker } from "@/modules/stores/components/item-picker";
import { share } from "@/modules/stores/policy";

import { itemForSale, sell } from "../actions";
import type { SaleItem, SaleLine } from "../counter";
import type { AllergyGroup } from "@/modules/prescribing/allergy-groups";
import { allergyTo } from "../policy";

interface Row { key: number; rx: string | null; item: SaleItem; batchId: string; quantity: string; reason: string; checkedById: string }
export interface SaleFormProps {
  storeId: string;
  requestKey: string;
  patient: { id: string } | null;
  prescriptionId: string | null;
  lines: SaleLine[];
  allergyFamilies: AllergyGroup[];
  allergies: { substance: string; genericName: string | null; reaction: string | null }[];
  checkers: { id: string; name: string }[];
  secondCheck: boolean;
  /** The patient is admitted: no payment here. */
  onRunningBill: boolean;
}

/** In paise, so that no rupee is lost to rounding on the screen. The server works it out again. */
const paise = (row: Row) => Math.round((Number(row.quantity) || 0) * Math.round((row.item.batches.find((b) => b.batchId === row.batchId)?.mrp ?? 0) * 100));

/** What is given, batch by batch. A prescription fills it in; nothing about the prescription itself can be changed. */
export function SaleForm({ storeId, requestKey, patient, prescriptionId, lines, allergies, allergyFamilies, checkers, secondCheck, onRunningBill }: SaleFormProps) {
  const [state, run, pending] = useActionState(sell, {});
  const [rows, setRows] = useState<Row[]>(() => lines.flatMap((l) => (l.item && l.left ? share(l.item.batches, l.left).map((p) => ({ rx: l.prescriptionLineId, item: l.item!, batchId: p.batch.batchId, quantity: String(p.quantity), reason: "", checkedById: "" })) : [])).map((r, key) => ({ ...r, key })));
  const next = useRef(rows.length), [choosing, setChoosing] = useState<string | null>(null), [note, setNote] = useState("");
  const set = (key: number, change: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...change } : r)));

  async function add(itemId: string, rx: string | null, wanted?: number | null) {
    const item = await itemForSale(storeId, itemId);
    setChoosing(null);
    if (!item?.batches.length) return setNote(item ? `${item.name}: none of it can be sold from this store.` : "That item is not for sale.");
    setNote("");
    const picks = wanted ? share(item.batches, wanted) : [{ batch: item.batches[0], quantity: "" }];
    setRows((all) => [...all, ...picks.map((p) => ({ key: next.current++, rx, item, batchId: p.batch.batchId, quantity: String(p.quantity), reason: "", checkedById: "" }))]);
  }
  /** One more batch of the same medicine, the next that is not used yet. */
  const more = (row: Row) => {
    const batch = row.item.batches.find((b) => !rows.some((r) => r.batchId === b.batchId));
    if (batch) setRows((all) => [...all, { ...row, key: next.current++, batchId: batch.batchId, quantity: "" }]);
  };

  const total = rows.reduce((t, r) => t + paise(r), 0), due = (total / 100).toFixed(2);
  const allergic = rows.flatMap((r) => { const a = allergyTo(allergies, { name: r.item.name, genericName: r.item.genericName }, allergyFamilies); return a ? [`${r.item.name}: allergy to ${a.substance}${a.reaction ? ` (${a.reaction})` : ""}`] : []; });
  const outside = rows.some((r) => r.item.prescriptionOnly && !r.rx);
  const asked = (rx: string | null) => lines.find((l) => l.prescriptionLineId === rx);

  const show = (row: Row) => {
    const line = asked(row.rx), other = !!line?.askedItemId && line.askedItemId !== row.item.id;
    return (
      <div key={row.key} role="group" aria-label={row.item.name} className="flex flex-wrap items-center gap-2 border-t py-2">
        <span className="min-w-40 flex-1">{row.item.name}{" "}{row.item.highRisk && <Badge variant="destructive">High risk</Badge>}{" "}{row.item.lookAlike && <Badge variant="outline">Looks like another</Badge>}{" "}{row.item.keepCold && <Badge variant="outline">Keep cold</Badge>}</span>
        <BatchSelect label={`Batch of ${row.item.name}`} batches={row.item.batches} value={row.batchId} onChange={(e) => set(row.key, { batchId: e.target.value })} />
        <Input aria-label={`Quantity of ${row.item.name}`} inputMode="decimal" required value={row.quantity} onChange={(e) => set(row.key, { quantity: e.target.value })} className="w-20 text-right" />
        <span className="w-16 text-xs text-muted-foreground">{row.item.unit}</span><span className="w-20 text-right tabular-nums">₹{(paise(row) / 100).toFixed(2)}</span>
        {row.item.batches.length > 1 && <Button type="button" size="sm" variant="ghost" onClick={() => more(row)}>Another batch</Button>}
        <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${row.item.name}`} onClick={() => setRows((all) => all.filter((r) => r !== row))}>Remove</Button>
        {other && <Input aria-label={`Why ${row.item.name} is given instead`} placeholder="Why this instead?" required maxLength={200} value={row.reason} onChange={(e) => set(row.key, { reason: e.target.value })} className="w-60" />}
        {row.item.highRisk && secondCheck && (
          <select aria-label={`Who checked ${row.item.name}`} required value={row.checkedById} onChange={(e) => set(row.key, { checkedById: e.target.value })} className="h-8 rounded-md border border-input bg-background px-1 text-sm">
            <option value="">Checked by another pharmacist…</option>{checkers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
      </div>
    );
  };

  return (
    <form
      className="flex flex-col gap-4 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        data.set("lines", JSON.stringify(rows.map((r) => ({ batchId: r.batchId, quantity: r.quantity, prescriptionLineId: r.rx, substituteReason: r.reason, checkedById: r.checkedById }))));
        startTransition(() => run(data));
      }}
    >
      <input type="hidden" name="storeId" value={storeId} /><input type="hidden" name="requestKey" value={requestKey} />
      {prescriptionId ? <input type="hidden" name="prescriptionId" value={prescriptionId} /> : patient && <input type="hidden" name="patientId" value={patient.id} />}
      {!patient && <div className="flex flex-wrap gap-3"><TextField label="Customer's name" name="customerName" required maxLength={120} /><TextField label="Mobile" name="customerMobile" type="tel" maxLength={20} className="w-36" /></div>}
      {lines.map((l) => {
        const mine = rows.filter((r) => r.rx === l.prescriptionLineId), now = mine.reduce((t, r) => t + (Number(r.quantity) || 0), 0), short = l.left !== null && l.left > 0 && now < l.left;
        return (
          <section key={l.prescriptionLineId} aria-label={l.asked} className="rounded-lg border px-3 py-2">
            <div className="flex flex-wrap items-baseline gap-x-3"><h3 className="font-medium">{l.asked}</h3><span className="text-muted-foreground">{l.dose}</span>
              <span className="ml-auto">{l.left === null ? "No quantity written" : l.left === 0 ? "Given in full" : `${l.left} to give`}{l.given > 0 && l.left !== 0 && `, ${l.given} given before`}</span></div>
            {l.left !== 0 && (
              <>
                {mine.map(show)}
                {l.left !== null && now > l.left && <p role="alert" className="text-destructive">That is more than is left on the prescription.</p>}
                {short && mine.length > 0 && <p className="text-muted-foreground">{Math.round((l.left! - now) * 1000) / 1000} stays to be given later.</p>}
                {!l.item?.batches.length && !mine.length && <p className="text-muted-foreground">{l.askedItemId ? "None in this store." : "Typed by the doctor, not from the list. Choose the item."}</p>}
                <div className="flex flex-wrap gap-2">
                  {l.item && l.item.batches.length > 0 && !mine.some((r) => r.item.id === l.item!.id) && <Button type="button" size="sm" variant="ghost" onClick={() => add(l.item!.id, l.prescriptionLineId, l.left)}>Give it</Button>}
                  <Button type="button" size="sm" variant="ghost" onClick={() => setChoosing(choosing === l.prescriptionLineId ? null : l.prescriptionLineId)}>{l.askedItemId ? "Give another medicine" : "Choose the item"}</Button>
                </div>
                {choosing === l.prescriptionLineId && <ItemPicker label={`Instead of ${l.asked}`} storeId={storeId} onPick={(i) => add(i.id, l.prescriptionLineId, short ? l.left! - now : null)} />}
              </>
            )}
          </section>
        );
      })}
      <section aria-label="Items" className="flex flex-col gap-1">
        <ItemPicker label={lines.length ? "Add something else" : "Add an item"} storeId={storeId} onPick={(i) => add(i.id, null)} />
        {rows.filter((r) => !r.rx).map(show)}
      </section>
      {note && <p role="alert" className="text-destructive">{note}</p>}
      {outside && <div className="flex flex-wrap gap-3"><TextField label="Prescribed by (outside doctor)" name="prescriberName" required maxLength={120} /><TextField label="Doctor's address" name="prescriberAddress" required maxLength={300} className="w-72 max-w-full" /></div>}
      {allergic.length > 0 && (
        <div role="alert" className="rounded-md border border-destructive p-3 text-destructive">
          <p className="font-medium">Allergy warning</p>{[...new Set(allergic)].map((a) => <p key={a}>{a}</p>)}
          <label className="mt-1 flex items-center gap-2"><input type="checkbox" name="allergyChecked" required /> I have checked this with the patient or the doctor</label>
        </div>
      )}
      <p className="text-base font-semibold">Total ₹{due} <span className="text-xs font-normal text-muted-foreground">tax included</span></p>
      {onRunningBill ? <p>The patient is admitted. This goes on the running bill; take no payment.</p> : <TenderFields amount={total ? due : ""} />}
      <div><Button type="submit" disabled={pending || !rows.length}>{onRunningBill ? "Give" : "Give and bill"}</Button></div>
      {state.error && <p role="alert" className="text-destructive">{state.error}</p>}
    </form>
  );
}
