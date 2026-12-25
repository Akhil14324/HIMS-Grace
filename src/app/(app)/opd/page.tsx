import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { PageHeader } from "@/components/shared/page-header";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { addDays, localParts, zonedTime } from "@/modules/appointments/policy";
import { EncounterTable } from "@/modules/care/encounter-table";
import { listDepartmentEncounters } from "@/modules/care/service";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";

export const metadata: Metadata = { title: "OPD" };

export default async function OpdPage({ searchParams }: PageProps<"/opd">) {
  await requireUser();
  const actor = await requireActor();
  const queueLink = permits(actor, "visit", "read") && <Link className="underline" href="/appointments/queue">Patient queue</Link>;
  if (!permits(actor, "encounter", "read")) {
    return (
      <>
        <AccessDenied title="OPD" needs="Encounters are open to clinical roles such as Doctor and Nurse." />
        <p className="text-sm">{queueLink}</p>
      </>
    );
  }
  const mine = (await searchParams).mine === "1";
  const branch = await shownBranch(await myBranches(actor));
  let rows: Awaited<ReturnType<typeof listDepartmentEncounters>> = [];
  if (branch) {
    const { date } = localParts(new Date(), branch.timezone);
    rows = await listDepartmentEncounters(actor, {
      branchId: branch.id, mine, from: zonedTime(date, 0, branch.timezone), to: zonedTime(addDays(date, 1), 0, branch.timezone),
    });
  }

  return (
    <>
      <PageHeader title="OPD" description={`Today's encounters${branch ? ` at ${branch.name}` : ""}. Clinical notes, prescriptions and orders are not built yet.`}>
        <div className="flex gap-4 text-sm">{queueLink}</div>
      </PageHeader>
      <nav aria-label="Whose encounters" className="flex gap-3 text-sm">
        <Link href="/opd" className={mine ? "underline" : "font-semibold"}>My departments</Link>
        <Link href="/opd?mine=1" className={mine ? "font-semibold" : "underline"}>Assigned to me</Link>
      </nav>
      <EncounterTable rows={rows} />
    </>
  );
}
