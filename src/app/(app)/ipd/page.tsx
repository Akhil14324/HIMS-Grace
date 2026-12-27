import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { SelectField } from "@/components/shared/fields";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { BedPanel } from "@/modules/inpatient/components/bed-panel";
import { Board, Counts } from "@/modules/inpatient/components/board";
import { InpatientNav } from "@/modules/inpatient/components/nav";
import { bedBoard, countAdvice } from "@/modules/inpatient/service";
import { shownBranch } from "@/modules/organization/current";

export const metadata: Metadata = { title: "Bed board" };

export default async function IpdPage({ searchParams }: PageProps<"/ipd">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "admission", "read")) {
    return <AccessDenied title="IPD: bed board" needs="Beds and admissions need a role such as Receptionist, Doctor, Nurse or Billing Executive." />;
  }
  const raw = await searchParams;
  const q = (name: string) => (typeof raw[name] === "string" ? (raw[name] as string) : "");
  const branch = await shownBranch(await branchesWith(actor, "admission", "read"));
  if (!branch) return <AccessDenied title="IPD: bed board" needs="Your role opens no branch." />;
  const [board, waiting] = await Promise.all([bedBoard(actor, { branchId: branch.id, wardId: q("ward") }), countAdvice(actor, branch.id)]);
  const address = (bed?: string) => `/ipd?${new URLSearchParams({ ...(q("ward") ? { ward: q("ward") } : {}), ...(bed ? { bed } : {}) })}${bed ? "#bed" : ""}`;
  return (
    <>
      <LiveRefresh topics={["bed"]} branch={branch.id} />
      <PageHeader title="IPD: bed board" description={branch.name}><InpatientNav actor={actor} /></PageHeader>
      <Counts counts={board.counts} />
      <div className="flex flex-wrap items-end gap-4 text-sm">
        <form className="flex flex-wrap items-end gap-2">
          <SelectField label="Ward" name="ward" defaultValue={q("ward")} key={q("ward")}>
            <option value="">All wards</option>
            {board.wards.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </SelectField>
          <Button type="submit" size="sm" variant="outline">Show</Button>
        </form>
        {waiting > 0 && <Link className="underline" href="/ipd/admit">{waiting} advised to be admitted</Link>}
      </div>
      {q("bed") && <BedPanel actor={actor} bedId={q("bed")} close={address()} />}
      <Board beds={board.beds} now={board.now} selected={q("bed")} linkTo={address} />
      {!board.beds.length && <p className="text-sm text-muted-foreground">There are no beds here yet. An administrator adds wards and beds.</p>}
    </>
  );
}
