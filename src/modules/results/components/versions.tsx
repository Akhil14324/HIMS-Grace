/** The signed versions of a report with their prints. The newest is the one in force. */
import Link from "next/link";

import { dateTimeIn } from "@/modules/appointments/policy";

export function Versions({ recordId, versions, zone }: { recordId: string; versions: { id: string; number: number; status: string; signedAt: Date | null; reason: string | null }[]; zone: string }) {
  const signed = versions.filter((v) => v.status === "SIGNED");
  return (
    <ul className="flex flex-col gap-1 text-sm" aria-label="Versions">
      {signed.map((v, i) => (
        <li key={v.id}>
          <Link className="underline" prefetch={false} href={i ? `/print/results/${recordId}?version=${v.number}` : `/print/results/${recordId}`}>{i ? `Print version ${v.number}` : "Print report"}</Link>
          <span className="text-muted-foreground"> · signed {dateTimeIn(v.signedAt!, zone)}{v.reason ? ` · corrected: ${v.reason}` : ""}{i ? " · replaced" : ""}</span>
        </li>
      ))}
    </ul>
  );
}
