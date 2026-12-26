import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/work/actions";
import { listUnrouted } from "@/modules/work/service";

export const metadata: Metadata = { title: "Requests not routed" };

export default async function UnroutedPage() {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "catalogue", "update")) {
    return <AccessDenied title="Requests not routed" needs="This needs the Hospital Admin or Super Admin role." />;
  }
  const rows = await listUnrouted(actor);
  return (
    <>
      <PageHeader title="Requests not routed" description="No switched-on department performs something these need. Fix the setup, then route again.">
        <Link className="text-sm underline" href="/administration">Administration</Link>
      </PageHeader>
      <Card>
        <CardContent>
          <ul className="divide-y text-sm" aria-label="Requests not routed">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-col gap-2 py-3" aria-label={`Request ${r.number}`}>
                <div className="flex flex-wrap gap-3">
                  <span className="font-mono">{r.number}</span>
                  <span className="font-medium">{r.service.name}</span>
                  {r.patient && <span>{r.patient.name} · {r.patient.uhid}</span>}
                </div>
                <p className="text-muted-foreground">{r.branch.name} · from {r.sourceDepartment.name} · {dateTimeIn(r.createdAt, r.branch.timezone)}</p>
                <p>{r.missing.length ? `No department for: ${r.missing.join(", ")}` : "A department is now set up."}</p>
                <div className="flex flex-wrap gap-2">
                  <ActionForm action={actions.routeAgain} hidden={{ id: r.id }} submit="Route again" />
                  <ActionForm action={actions.cancelUnrouted} hidden={{ id: r.id }} submit="Cancel request" variant="outline" />
                </div>
              </li>
            ))}
            {!rows.length && <li className="py-3 text-muted-foreground">Every request has been routed.</li>}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
