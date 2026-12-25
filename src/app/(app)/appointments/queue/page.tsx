import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { bookingChoices } from "@/modules/appointments/availability";
import { AppointmentsNav } from "@/modules/appointments/components/nav";
import { PlaceFields } from "@/modules/appointments/components/place-fields";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import * as actions from "@/modules/queue/actions";
import { QueueTable } from "@/modules/queue/components/queue-table";
import { listQueue } from "@/modules/queue/service";

export const metadata: Metadata = { title: "Queue" };

export default async function QueuePage({ searchParams }: PageProps<"/appointments/queue">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "visit", "read")) {
    return <AccessDenied title="Queue" needs="Queues need a role with access to visits." />;
  }
  const raw = await searchParams;
  const q = (name: string) => (typeof raw[name] === "string" ? (raw[name] as string) : "");
  const choices = await bookingChoices(actor);
  const branch = await shownBranch(choices.branches, q("branch"));
  const departmentId = q("departmentId");
  const providerId = q("providerId");
  const closed = q("closed") === "on";
  const rows = branch ? await listQueue(actor, { branchId: branch.id, timeZone: branch.timezone, departmentId, providerId, closed }) : [];
  const department = choices.departments.find((d) => d.id === departmentId && d.branchId === branch?.id);
  const names = [...new Map(rows.map((r) => [r.departmentId, r.department.name])).entries()];

  return (
    <>
      <PageHeader title="Queue" description={branch ? `Today at ${branch.hospital.name} · ${branch.name}` : "No branch"}>
        <AppointmentsNav actor={actor} />
      </PageHeader>
      <Card>
        <CardContent className="flex flex-col gap-3">
          <form className="flex flex-wrap items-end gap-3" action="/appointments/queue">
            <PlaceFields key={`${branch?.id}${departmentId}${providerId}`} choices={choices} branch={branch?.id} department={departmentId} doctor={providerId} any />
            <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="closed" defaultChecked={closed} /> Show completed and cancelled</label>
            <Button type="submit" size="sm" variant="outline">Show</Button>
          </form>
          {department && (
            <div className="flex flex-wrap items-center gap-4 text-sm">
              {permits(actor, "visit", "update") && (
                <ActionForm action={actions.callNext} hidden={{ departmentId: department.id, providerId }} submit={`Call next: ${department.name}`} />
              )}
              <Link className="underline" href={`/appointments/queue/display?departmentId=${department.id}`}>Waiting-room display</Link>
            </div>
          )}
          {!department && names.length > 0 && (
            <p className="text-sm text-muted-foreground">
              Choose a department to call the next patient or open its waiting-room display.
            </p>
          )}
        </CardContent>
      </Card>
      <QueueTable actor={actor} rows={rows} />
    </>
  );
}
