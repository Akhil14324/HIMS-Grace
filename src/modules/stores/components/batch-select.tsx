import { expiryText } from "../policy";
import type { BatchChoice } from "../views";

/** Chooses a batch, the soonest to expire first. */
export const BatchSelect = ({ batches, label, ...props }: { batches: BatchChoice[]; label: string } & React.ComponentProps<"select">) => (
  <select aria-label={label} className="h-8 max-w-full rounded-md border border-input bg-background px-1 text-sm" {...props}>
    {batches.map((b) => <option key={b.batchId} value={b.batchId}>{`${b.batchNumber} · ${expiryText(b.expiry)} · ${b.quantity} here · ₹${b.mrp.toFixed(2)}`}</option>)}
  </select>
);
