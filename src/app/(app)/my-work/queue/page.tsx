import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { SelectField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";
import { Requests } from "@/modules/work/components/requests";
import { QUEUE_STATES } from "@/modules/work/policy";
import { departmentQueue } from "@/modules/work/service";

export const metadata: Metadata = { title: "Department queues" };

export default async function QueuePage({ searchParams }: PageProps<"/my-work/queue">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "work-item", "read")) {
    return <AccessDenied title="Department queues" needs="This needs a role that works with service requests." />;
  }
  const branch = await shownBranch(await myBranches(actor));
  const asked = await searchParams;
  const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);
  const queue = branch ? await departmentQueue(actor, branch.id, { departmentId: one(asked.department), state: one(asked.state) }) : null;

  return (
    <>
      <PageHeader title="Department queues" description={branch ? `Service tasks at ${branch.name}` : "No branch is open to you."}>
        <Link className="text-sm underline" href="/my-work">My Work</Link>
      </PageHeader>
      {queue && !queue.departmentId && <p className="text-sm">No department has a task you can see.</p>}
      {queue?.departmentId && (
        <>
          <form key={`${queue.departmentId}:${queue.state}`} className="flex flex-wrap items-end gap-3">
            <SelectField label="Department" name="department" defaultValue={queue.departmentId}>
              {queue.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </SelectField>
            <SelectField label="Status" name="state" defaultValue={queue.state}>
              {Object.entries(QUEUE_STATES).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
            </SelectField>
            <Button type="submit" variant="outline">Show</Button>
          </form>
          <Card>
            <CardContent>
              <Requests rows={queue.rows} label="Department queue" empty="No task with this status." showPatient />
            </CardContent>
          </Card>
        </>
      )}
    </>
  );
}
