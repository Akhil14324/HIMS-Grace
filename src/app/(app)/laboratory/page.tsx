import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AccessDenied } from "@/components/shared/access-denied";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { seesBlood } from "@/modules/blood/service";
import { requireUser } from "@/modules/identity/service";
import { findOrders } from "@/modules/laboratory/actions";
import { LAB_STATES } from "@/modules/laboratory/policy";
import { labList, workplaces, type LabRow } from "@/modules/laboratory/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";
import { OrderFinder } from "@/modules/results/components/order-finder";
import { OrderFilter, OrderList, type OrderRow } from "@/modules/results/components/order-list";

export const metadata: Metadata = { title: "Laboratory" };

function actionOf(r: LabRow): OrderRow["action"] {
  if (r.state === "TO_COLLECT" && !r.blocked) return { href: `/laboratory/collect/${r.requestId}`, label: "Collect", main: !r.paymentDue };
  if (!r.ours) return r.state === "COLLECTED" ? { href: `/laboratory/collect/${r.requestId}`, label: "Labels", main: false } : null;
  const open = (label: string, main: boolean) => ({ href: `/laboratory/orders/${r.requestId}`, label, main });
  switch (r.state) {
    case "COLLECTED": return open("Receive", true);
    case "RECEIVED": return open("Enter results", true);
    case "ENTERED": return open("Check and sign", true);
    default: return r.state === "CLOSED" ? null : open("Open", false);
  }
}

export default async function LaboratoryPage({ searchParams }: PageProps<"/laboratory">) {
  await requireUser();
  const actor = await requireActor();
  const branch = await shownBranch(await myBranches(actor));
  const place = branch ? await workplaces(actor, branch.id) : null;
  if (branch && !place!.laboratories.length && !place!.wards.length && seesBlood(actor)) redirect("/laboratory/blood");
  if (!branch || (!place!.laboratories.length && !place!.wards.length)) {
    return <AccessDenied title="Laboratory" needs="This page is for Laboratory Technicians and Pathologists, and for nurses who take samples in their own department." />;
  }
  const asked = await searchParams;
  const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);
  const list = await labList(actor, branch, { state: one(asked.state), serviceId: one(asked.service), date: one(asked.date) });
  const rows = list.rows.map((r): OrderRow => ({
    ...r, name: r.test, action: actionOf(r), alert: r.needsNewSample ? "New sample needed" : null,
    detail: r.sample?.number ?? [r.setup.sampleType, r.setup.container, r.setup.outsideLab && `sent to ${r.setup.outsideLab}`].filter(Boolean).join(", "),
  }));

  return (
    <>
      <PageHeader title="Laboratory" description={`${list.laboratory ? "Tests" : "Samples for the tests of your department"} at ${branch.name}`}>{seesBlood(actor) && <Link className="text-sm underline" href="/laboratory/blood">Blood</Link>}</PageHeader>
      <LiveRefresh topics={["order", "result", "billing"]} branch={branch.id} />
      {list.laboratory && <OrderFinder find={findOrders} path="/laboratory/orders" label="Find: Patient ID, name or sample number" />}
      <Card>
        <CardContent className="flex flex-col gap-3">
          <OrderFilter states={LAB_STATES} tests={list.tests} label="Test" filter={{ state: list.state, service: one(asked.service), date: list.date }} />
          <OrderList rows={rows} zone={branch.timezone} label="Laboratory orders" empty="No order with this status. New orders appear here by themselves." />
          {list.more && <p className="text-sm text-muted-foreground">Only the first 50 are shown. Choose a status, test or date.</p>}
        </CardContent>
      </Card>
    </>
  );
}
