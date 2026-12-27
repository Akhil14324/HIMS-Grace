import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { orWhy } from "@/modules/pharmacy/components/parts";
import { doseText } from "@/modules/pharmacy/policy";
import { getMedicineRequest } from "@/modules/pharmacy/service";
import { Paper } from "@/modules/printing/components/paper";
import { countCopy, letterheadOf } from "@/modules/printing/service";
import { amount, expiryText, itemText } from "@/modules/stores/policy";

export const metadata: Metadata = { title: "Medicine issue slip" };

export default async function PrintRequestPage({ params }: PageProps<"/print/pharmacy/request/[id]">) {
  await requireUser();
  const actor = await requireActor(), { id } = await params, { value: request } = await orWhy(getMedicineRequest(actor, id));
  if (!request) return <main className="p-6"><AccessDenied title="Medicine issue slip" needs="This request does not exist, or your role does not open it." /></main>;
  const { branchId } = request.store, copy = await countCopy(actor, "issue-slip", id, { patientId: request.patientId, branchId });
  const given = request.pharmacySales.flatMap((s) => s.pharmacySaleLines);
  return (
    <Paper letterhead={await letterheadOf(branchId, "issue-slip")} title="Medicine issue slip" copy={copy} back={{ href: `/pharmacy/requests/${id}`, label: "Back to request" }}>
      <div className="flex flex-wrap justify-between gap-4"><div><p className="font-semibold">{[request.patient.givenName, request.patient.familyName].filter(Boolean).join(" ")}</p><p>Patient ID {request.patient.uhid}</p>{request.admission && <p>Admission {request.admission.number}</p>}</div><div className="text-right"><p>{request.number}</p><p>{request.department.name}</p><p>{dateTimeIn(request.createdAt, request.store.branch.timezone)}</p></div></div>
      <table className="w-full"><thead><tr className="border-b border-black text-left"><th className="py-1">Asked for</th><th>Dose</th><th className="text-right">Asked</th><th className="text-right">Given</th></tr></thead><tbody>{request.lines.map((l) => <tr key={l.id} className="border-b"><td className="py-1">{itemText(l.item)}</td><td>{l.prescriptionLine && doseText(l.prescriptionLine)}</td><td className="text-right">{amount(l.quantity)} {l.item.unit}</td><td className="text-right">{amount(l.issuedQuantity)}</td></tr>)}</tbody></table>
      {given.length > 0 && <><p className="font-semibold">Batches</p><ul>{given.map((l) => <li key={l.id}>{itemText(l.item)}: batch {l.batch.batchNumber}, expiry {expiryText(l.batch.expiry)}, {amount(l.quantity)} {l.item.unit}</li>)}</ul></>}
      <div className="flex justify-between pt-10"><p>Given by</p><p>Received by</p></div>
    </Paper>
  );
}
