import type { Metadata } from "next";
import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { dateTimeIn } from "@/modules/appointments/policy";
import { OpenCounterForm } from "@/modules/billing/components/open-counter";
import { requireUser } from "@/modules/identity/service";
import { checkWardReturn } from "@/modules/pharmacy/actions";
import { PharmacyFinder } from "@/modules/pharmacy/components/finder";
import { atCounter, NoPharmacy, PharmacyNav } from "@/modules/pharmacy/components/parts";
import { pharmacyHome } from "@/modules/pharmacy/service";
import { Empty, Section, Status } from "@/modules/stores/components/parts";
import { amount, itemText, REQUEST_LABEL } from "@/modules/stores/policy";

export const metadata: Metadata = { title: "Pharmacy" };

export default async function PharmacyPage() {
  await requireUser();
  const { actor, branch, dispenses } = await atCounter();
  if (!dispenses) return <NoPharmacy title="Pharmacy" />;
  const home = await pharmacyHome(actor, branch.id);
  return (
    <>
      <PageHeader title="Pharmacy" description={`Waiting at ${branch.name}`}><Button asChild size="sm"><Link href="/pharmacy/sale">Counter sale</Link></Button></PageHeader>
      <PharmacyNav />
      <LiveRefresh topics={["pharmacy"]} branch={branch.id} />
      <PharmacyFinder />
      {!home.stores.length && <Empty>No pharmacy store of this branch is open to you. An administrator sets that up.</Empty>}
      {home.stores.length > 0 && !home.counter && <Section title="Your cash counter is closed" note="Open it before taking cash. Other ways of paying work without it."><OpenCounterForm branchId={branch.id} /></Section>}
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Section title={`Prescriptions (${home.prescriptions.length})`} note="Issued in the last 7 days and not fully given. In-patients come through ward requests.">
          {home.prescriptions.length ? <ul className="divide-y">{home.prescriptions.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 py-1.5"><Link className="underline" href={`/pharmacy/sale?prescription=${p.id}`}>{p.patient} · {p.uhid}</Link><span className="text-muted-foreground">{p.number} · {p.doctor}</span>{p.started && <Badge variant="outline">Partly given</Badge>}<span className="ml-auto text-muted-foreground">{dateTimeIn(p.issuedAt, branch.timezone)}</span></li>
          ))}</ul> : <Empty>No prescription is waiting.</Empty>}
        </Section>
        <Section title={`Ward requests (${home.requests.length})`}>
          {home.requests.length ? <ul className="divide-y">{home.requests.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 py-1.5"><Link className="underline" href={`/pharmacy/requests/${r.id}`}>{[r.patient.givenName, r.patient.familyName].filter(Boolean).join(" ")} · {r.patient.uhid}</Link><span className="text-muted-foreground">{r.number} · {r.department.name} · {r._count.medicineRequestLines} items</span>{r.priority !== "ROUTINE" && <Badge variant="destructive">{r.priority === "URGENT" ? "Urgent" : "Emergency"}</Badge>}<Status value={r.status} labels={REQUEST_LABEL} /></li>
          ))}</ul> : <Empty>No ward is waiting.</Empty>}
        </Section>
        <Section title={`Returned by wards (${home.returns.length})`} note="Kept apart until you have looked at them. The patient's bill has already gone down.">
          {home.returns.length ? <ul className="divide-y">{home.returns.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2"><span><span className="font-medium">{itemText(r.item)}</span>, {amount(r.quantity)} {r.item.unit}, batch {r.batch.batchNumber}</span><span className="text-muted-foreground">{r.from} · {r.patient} · {r.reason}</span>
              <span className="flex gap-2">{r.usable && <ActionForm action={checkWardReturn} hidden={{ id: r.id, good: "yes" }} submit="Good: back on the shelf" variant="outline" />}<ActionForm action={checkWardReturn} hidden={{ id: r.id, good: "no" }} submit="Destroyed" variant="outline" /></span></li>
          ))}</ul> : <Empty>Nothing to check.</Empty>}
        </Section>
      </div>
    </>
  );
}
