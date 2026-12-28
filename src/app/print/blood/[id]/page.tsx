import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { dateTimeIn, localParts } from "@/modules/appointments/policy";
import { COMPONENT_LABEL, GROUP_LABEL } from "@/modules/blood/policy";
import { bloodSlip } from "@/modules/blood/service";
import { requireUser } from "@/modules/identity/service";
import { Paper } from "@/modules/printing/components/paper";
import { countCopy, letterheadOf } from "@/modules/printing/service";

export const metadata: Metadata = { title: "Blood slip" };

/** Goes with the bag to the ward: what two people compare at the bedside. */
export default async function BloodSlip({ params }: PageProps<"/print/blood/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const found = await bloodSlip(actor, (await params).id);
  if (!found) return <main className="p-6"><AccessDenied title="Blood slip" needs="This slip does not exist, or the patient is not in your care." /></main>;
  const { issue: i, request: r } = found, zone = r.branch.timezone;
  const facts: [string, string][] = [
    ["Patient", r.patient?.name ?? ""], ["Patient ID", r.patient?.uhid ?? ""], ["Patient's group", r.patientGroup ? GROUP_LABEL[r.patientGroup] : "NOT TESTED"], ["Department", r.encounter.department.name],
    ["Bag number", i.unit.number], ["Group on the bag", GROUP_LABEL[i.unit.group]], ["Kind", COMPONENT_LABEL[i.unit.component]], ["Good until", localParts(i.unit.expiresAt, zone).date], ["From", i.unit.source], ["Matched", found.matched ? "Yes" : "NO: given in an emergency"],
    ["Given out", `${dateTimeIn(i.createdAt, zone)} by ${i.issuedBy.name}`], ["Taken by", i.takenBy],
  ];
  return (
    <Paper letterhead={await letterheadOf(r.branchId, "blood-slip")} title="Blood slip" copy={await countCopy(actor, "blood-slip", i.id, r)} back={{ href: `/laboratory/blood/requests/${r.id}`, label: "Back to the request" }}>
      <p>{i.number} · {r.number}</p>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2">{facts.map(([l, v]) => <div key={l}><dt className="text-xs">{l}</dt><dd className="text-base font-semibold">{v}</dd></div>)}</dl>
      <p className="font-semibold">Do not start if the name, the Patient ID or the bag number differs in any way.</p>
      <div className="grid grid-cols-2 gap-10 pt-8">{["Checked by, name and time", "Checked by, name and time", "Started at", "Ended at, amount and any reaction"].map((l, n) => <p key={n} className="border-t border-black pt-1">{l}</p>)}</div>
    </Paper>
  );
}
