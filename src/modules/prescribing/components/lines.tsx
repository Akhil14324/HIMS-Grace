/** An issued prescription in words, with a way to stop one medicine. */
import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";

import { stopMedicine } from "../actions";
import type { LineView } from "../service";

export const lineText = (l: LineView) => [l.dose, l.timing, l.days && `for ${l.days} days`, l.route, l.food?.toLowerCase(), l.instructions].filter(Boolean).join(" · ");

export function PrescriptionLines({ lines, path, mayStop = false }: { lines: LineView[]; path: string; mayStop?: boolean }) {
  return (
    <ol className="divide-y text-sm" aria-label="Medicines prescribed">
      {lines.map((l) => (
        <li key={l.id} className="py-2">
          <p><span className={`font-medium ${l.stoppedAt ? "line-through" : ""}`}>{l.medicineName}</span>{" "}
            {l.genericName && <span className="text-muted-foreground">{l.genericName}</span>} {!l.itemId && <Badge variant="outline">Not stocked</Badge>}</p>
          <p>{lineText(l)}{l.quantity && ` · ${l.quantity}${l.unit ? ` ${l.unit}` : ""} in all`}</p>
          {l.overrideReason && <p className="text-muted-foreground">Went on after a warning: {l.overrideReason}</p>}
          {l.stoppedAt && <p>Stopped: {l.stopReason}</p>}
          {mayStop && !l.stoppedAt && (
            <details>
              <summary className="cursor-pointer text-muted-foreground underline">Stop</summary>
              <ActionForm action={stopMedicine} hidden={{ lineId: l.id, path }} submit="Stop medicine" variant="outline" className="mt-1 flex flex-wrap items-end gap-2">
                <TextField label="Reason for stopping" name="reason" required maxLength={300} />
              </ActionForm>
            </details>
          )}
        </li>
      ))}
    </ol>
  );
}
