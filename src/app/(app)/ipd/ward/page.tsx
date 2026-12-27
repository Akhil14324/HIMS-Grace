import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { SelectField } from "@/components/shared/fields";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { InpatientNav } from "@/modules/inpatient/components/nav";
import { wardList } from "@/modules/nursing/service";
import { shownBranch } from "@/modules/organization/current";

export const metadata: Metadata = { title: "My ward" };

export default async function WardPage({ searchParams }: PageProps<"/ipd/ward">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "admission", "read") || !permits(actor, "clinical-history", "read")) return <AccessDenied title="My ward" needs="The ward list is for doctors and nurses." />;
  const branch = await shownBranch(await branchesWith(actor, "admission", "read"));
  if (!branch) return <AccessDenied title="My ward" needs="Your role opens no branch." />;
  const { ward } = await searchParams;
  const chosen = typeof ward === "string" ? ward : "";
  const { wards, rows, timezone } = await wardList(actor, { branchId: branch.id, wardId: chosen });
  const total = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((t, r) => t + pick(r), 0);
  return (
    <>
      <LiveRefresh topics={["ward", "pharmacy", "bed"]} branch={branch.id} />
      <PageHeader title="My ward" description={`${rows.length} in-patients · ${total((r) => r.doses.overdue)} doses overdue · ${total((r) => r.doses.due)} due now · ${rows.filter((r) => r.vitalsDue).length} need vital signs`}><InpatientNav actor={actor} /></PageHeader>
      <form className="flex flex-wrap items-end gap-2 text-sm">
        <SelectField label="Ward" name="ward" defaultValue={chosen} key={chosen}><option value="">All my wards</option>{wards.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</SelectField>
        <Button type="submit" size="sm" variant="outline">Show</Button>
      </form>
      {rows.length ? (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" aria-label="Patients">
          {rows.map((r) => (
            <li key={r.id}>
              <Card size="sm" className="h-full">
                <CardContent className="flex flex-col gap-2 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <Link className="font-medium underline" href={`/ipd/admissions/${r.id}?tab=${r.doses.due + r.doses.overdue ? "medicines" : "nursing"}`}>{r.patient?.name ?? "Patient"}</Link>
                    <span className="text-muted-foreground">{r.ward} · <span className="font-medium text-foreground">{r.bed}</span></span>
                  </div>
                  <p className="text-muted-foreground">{r.patient?.uhid} · {r.doctor}{r.diagnosis && ` · ${r.diagnosis}`}</p>
                  <div className="flex flex-wrap gap-2">
                    {!!r.doses.overdue && <Badge variant="destructive">{r.doses.overdue} overdue</Badge>}
                    {!!r.doses.due && <Badge>{r.doses.due} due now</Badge>}
                    {r.vitalsDue && <Badge variant="secondary">Vital signs due</Badge>}
                    {!!r.newOrders && <Badge variant="secondary">{r.newOrders} new {r.newOrders === 1 ? "order" : "orders"}</Badge>}
                    {!!r.toReceive && <Badge variant="secondary">Medicines to receive</Badge>}
                    {r.discharge && <Badge variant="outline">{r.discharge === "decided" ? "Discharge decided" : "Discharge expected"}</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground">Vital signs: {r.lastVitals ? dateTimeIn(r.lastVitals, timezone) : "not taken yet"}</p>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">No patients are in your care here.</p>}
    </>
  );
}
