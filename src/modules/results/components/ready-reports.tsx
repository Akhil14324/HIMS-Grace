/** Reports of the doctor's own orders, also after the consultation has ended: corrections and critical values must not be missed. */
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import type { Actor } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";

import { resultsReady } from "../service";

export async function ReadyReports({ actor }: { actor: Actor }) {
  const rows = await resultsReady(actor);
  if (!rows.length) return null;
  const alert = rows.some((r) => r.attention || r.corrected);
  return (
    <details className="rounded-lg border p-3 text-sm" open={alert}>
      <summary className="cursor-pointer font-medium">Reports of my orders, last 3 days ({rows.length})</summary>
      <ul className="mt-2 divide-y" aria-label="Reports of my orders">
        {rows.map((r) => (
          <li key={r.recordId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1">
            <Link className="underline" prefetch={false} href={r.patient ? `/patients/${r.patient.id}?tab=results` : `/print/results/${r.recordId}`}>{r.test}</Link>
            <span>{r.patient ? `${r.patient.name} · ${r.patient.uhid}` : ""}</span>
            {r.attention && <Badge variant="destructive">{r.kind === "laboratory" ? "Critical value" : "Urgent finding"}</Badge>}
            {r.corrected && <Badge variant="secondary">Corrected report</Badge>}
            <span className="text-muted-foreground">{dateTimeIn(r.signedAt, r.timezone)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
