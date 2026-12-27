import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { BedPanel } from "@/modules/inpatient/components/bed-panel";
import { Board, Counts } from "@/modules/inpatient/components/board";
import { InpatientNav } from "@/modules/inpatient/components/nav";
import { bedBoard } from "@/modules/inpatient/service";
import { shownBranch } from "@/modules/organization/current";

export const metadata: Metadata = { title: "Intensive care" };

export default async function IcuPage({ searchParams }: PageProps<"/icu">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "admission", "read")) return <AccessDenied title="ICU: intensive care" needs="Beds and admissions need a role such as Receptionist, Doctor, Nurse or Billing Executive." />;
  const branch = await shownBranch(await branchesWith(actor, "admission", "read"));
  if (!branch) return <AccessDenied title="ICU: intensive care" needs="Your role opens no branch." />;
  const { bed } = await searchParams;
  const board = await bedBoard(actor, { branchId: branch.id, critical: true });
  return (
    <>
      <LiveRefresh topics={["bed"]} branch={branch.id} />
      <PageHeader title="ICU: intensive care" description={`${branch.name}. Beds of an intensive care type, whichever ward they are in.`}><InpatientNav actor={actor} /></PageHeader>
      <Counts counts={board.counts} />
      {typeof bed === "string" && <BedPanel actor={actor} bedId={bed} close="/icu" />}
      <Board beds={board.beds} now={board.now} selected={typeof bed === "string" ? bed : undefined} linkTo={(id) => `/icu?bed=${id}#bed`} />
      {!board.beds.length && <p className="text-sm text-muted-foreground">No bed here has an intensive care type. An administrator sets bed types.</p>}
    </>
  );
}
