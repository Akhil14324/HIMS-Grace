import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";
import { findOrders } from "@/modules/radiology/actions";
import { SCAN_STATES, type ScanState } from "@/modules/radiology/policy";
import { scanList } from "@/modules/radiology/service";
import { OrderFinder } from "@/modules/results/components/order-finder";
import { OrderFilter, OrderList } from "@/modules/results/components/order-list";
import { orRefused } from "@/modules/results/refused";

export const metadata: Metadata = { title: "Radiology" };

const NEXT: Record<ScanState, [label: string, main: boolean] | null> = {
  TO_BOOK: ["Book or start", true], BOOKED: ["Start", true], UNDER_WAY: ["Finish", true], DONE: ["Report", true], REPORTED: ["Check and sign", true], SIGNED: ["Open", false], CLOSED: null,
};

export default async function RadiologyPage({ searchParams }: PageProps<"/radiology">) {
  await requireUser();
  const actor = await requireActor();
  const branch = await shownBranch(await myBranches(actor));
  const asked = await searchParams;
  const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);
  const list = branch ? await orRefused(scanList(actor, branch, { state: one(asked.state), serviceId: one(asked.service), date: one(asked.date) })) : null;
  if (!branch || !list) return <AccessDenied title="Radiology" needs="This page is for Radiologists and Radiology Technicians." />;
  const rows = list.rows.map((r) => ({
    ...r, name: r.scan, alert: r.needsFormF ? "Form F not signed" : null, detail: r.booked ? `${dateTimeIn(r.booked.at, branch.timezone)}${r.booked.room ? `, ${r.booked.room}` : ""}` : null,
    action: NEXT[r.state] && { href: `/radiology/orders/${r.requestId}`, label: NEXT[r.state]![0], main: NEXT[r.state]![1] },
  }));
  return (
    <>
      <PageHeader title="Radiology" description={`Scans at ${branch.name}`}><Link className="text-sm underline" href="/radiology/form-f">Form F register</Link></PageHeader>
      <LiveRefresh topics={["order", "result", "billing"]} branch={branch.id} />
      <OrderFinder find={findOrders} path="/radiology/orders" label="Find: Patient ID, name or study number" />
      <Card>
        <CardContent className="flex flex-col gap-3">
          <OrderFilter states={SCAN_STATES} tests={list.scans} label="Scan" filter={{ state: list.state, service: one(asked.service), date: list.date }} />
          <OrderList rows={rows} zone={branch.timezone} label="Radiology orders" empty="No order with this status. New orders appear here by themselves." />
          {list.more && <p className="text-sm text-muted-foreground">Only the first 50 are shown. Choose a status, scan or date.</p>}
        </CardContent>
      </Card>
    </>
  );
}
