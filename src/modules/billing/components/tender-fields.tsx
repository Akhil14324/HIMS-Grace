"use client";

import { useState } from "react";

import { SelectField, TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";

import { MODE_LABEL } from "../policy";

/** One or several payments. The first amount follows `amount` until someone types their own. */
export function TenderFields({ amount = "" }: { amount?: string }) {
  const [typed, setTyped] = useState<string | null>(null);
  const [rows, setRows] = useState([{ id: 0, mode: "CASH" }]);
  return (
    <div className="flex flex-col gap-2">
      {rows.map((row, i) => (
        <div key={row.id} role="group" aria-label={`Payment ${i + 1}`} className="flex flex-wrap items-end gap-2">
          <SelectField label="Paid by" name="mode" value={row.mode} onChange={(e) => setRows(rows.map((r) => (r === row ? { ...r, mode: e.target.value } : r)))} style={{ minWidth: "9rem" }}>
            {Object.entries(MODE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </SelectField>
          {i === 0
            ? <TextField label="Amount (₹)" name="amount" inputMode="decimal" className="w-32" value={typed ?? amount} onChange={(e) => setTyped(e.target.value)} />
            : <TextField label="Amount (₹)" name="amount" inputMode="decimal" className="w-32" />}
          {row.mode === "CASH" ? <input type="hidden" name="reference" value="" /> : <TextField label="Reference number" name="reference" required maxLength={100} className="w-44" />}
          {i > 0 && <Button type="button" size="sm" variant="ghost" onClick={() => setRows(rows.filter((r) => r !== row))}>Remove</Button>}
        </div>
      ))}
      {rows.length < 5 && (
        <div><Button type="button" size="sm" variant="ghost" onClick={() => setRows([...rows, { id: rows.at(-1)!.id + 1, mode: "UPI" }])}>Add another payment</Button></div>
      )}
    </div>
  );
}
