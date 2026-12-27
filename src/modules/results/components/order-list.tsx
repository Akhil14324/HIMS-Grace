/** The work list of the laboratory and of radiology. */
import Link from "next/link";

import { SelectField, TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { Priority } from "@/generated/prisma/client";
import { dateTimeIn } from "@/modules/appointments/policy";
import type { LabState } from "@/modules/laboratory/policy";
import type { ScanState } from "@/modules/radiology/policy";

import { Due, PriorityBadge, StateBadge } from "./badges";

export function OrderFilter({ states, tests, label, filter }: {
  states: Record<string, string>; tests: { id: string; name: string }[]; label: string; filter: { state: string | null; service?: string; date: string | null };
}) {
  return (
    <form className="flex flex-wrap items-end gap-3" key={`${filter.state}:${filter.service}:${filter.date}`}>
      <SelectField label="Status" name="state" defaultValue={filter.state ?? ""}>
        <option value="">Open, and finished today</option>
        {Object.entries(states).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </SelectField>
      <SelectField label={label} name="service" defaultValue={filter.service ?? ""}>
        <option value="">All</option>
        {tests.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </SelectField>
      <TextField label="Date" name="date" type="date" defaultValue={filter.date ?? ""} className="w-40" />
      <Button type="submit" size="sm" variant="outline">Show</Button>
    </form>
  );
}

export interface OrderRow {
  requestId: string; number: string; state: LabState | ScanState; name: string; priority: Priority; orderedAt: Date; orderedBy: string; from: string;
  patient: { name: string; uhid: string } | null; paymentDue: boolean; overdue: boolean; blocked: boolean; correcting: boolean; corrected: boolean;
  /** Extra words such as a sample number, a booking or what is missing. */
  detail?: string | null;
  alert?: string | null;
  /** Where the next piece of work is done. Null for people who only look. */
  action: { href: string; label: string; main: boolean } | null;
}

export function OrderList({ rows, zone, label, empty }: { rows: OrderRow[]; zone: string; label: string; empty: string }) {
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y text-sm" aria-label={label}>
      {rows.map((r) => (
        <li key={r.requestId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3" aria-label={`Order ${r.number}`}>
          <div className="min-w-0 flex-1 basis-72">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{r.name}</span>
              <PriorityBadge priority={r.priority} />
              <StateBadge state={r.state} />
              {r.paymentDue && <Due />}
              {r.alert && <Badge variant="destructive">{r.alert}</Badge>}
              {r.overdue && <Badge variant="destructive">Overdue</Badge>}
              {r.blocked && <Badge variant="secondary">Waiting for another department</Badge>}
              {r.corrected && <Badge variant="secondary">Corrected</Badge>}
              {r.correcting && <Badge variant="secondary">Correction not signed</Badge>}
            </div>
            <p>{r.patient ? <>{r.patient.name} · <span className="font-mono">{r.patient.uhid}</span></> : <span className="text-muted-foreground">Patient not open to your role</span>}</p>
            <p className="text-muted-foreground">
              {[r.detail, `${r.from}, ${r.orderedBy}`, dateTimeIn(r.orderedAt, zone), r.number].filter(Boolean).join(" · ")}
            </p>
          </div>
          {r.action && <Button asChild size="sm" variant={r.action.main ? "default" : "outline"}><Link href={r.action.href} aria-label={`${r.action.label} ${r.number}`}>{r.action.label}</Link></Button>}
        </li>
      ))}
    </ul>
  );
}
