import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/pharmacy/actions";
import { atCounter, NoPharmacy, orWhy, PharmacyNav } from "@/modules/pharmacy/components/parts";
import { IssueLines } from "@/modules/pharmacy/components/issue-lines";
import { doseText } from "@/modules/pharmacy/policy";
import { getMedicineRequest, issueChoices } from "@/modules/pharmacy/service";
import { Section, Status } from "@/modules/stores/components/parts";
import { amount, itemText, REQUEST_LABEL } from "@/modules/stores/policy";

export const metadata: Metadata = { title: "Ward request" };

export default async function WardRequestPage({ params }: PageProps<"/pharmacy/requests/[id]">) {
  await requireUser();
  const { actor, dispenses } = await atCounter(), { id } = await params;
  if (!dispenses) return <NoPharmacy title="Ward request" />;
  const { value: request } = await orWhy(getMedicineRequest(actor, id));
  if (!request) return <AccessDenied title="Ward request" needs="This request does not exist, or it is not open to your role." />;
  const zone = request.store.branch.timezone, open = request.status === "REQUESTED" || request.status === "PART_ISSUED";
  const choices = open ? await issueChoices(actor, request.storeId, request.lines.map((l) => l.itemId)) : null;
  return (
    <>
      <PageHeader title={`${[request.patient.givenName, request.patient.familyName].filter(Boolean).join(" ")} · ${request.patient.uhid}`} description={`Request ${request.number} from ${request.department.name}${request.admission ? ` · admission ${request.admission.number}` : ""}`}>
        <div className="flex flex-wrap items-center gap-3 text-sm">{request.priority !== "ROUTINE" && <Badge variant="destructive">{request.priority === "URGENT" ? "Urgent" : "Emergency"}</Badge>}<Status value={request.status} labels={REQUEST_LABEL} /><Link prefetch={false} className="underline" href={`/print/pharmacy/request/${id}`}>Print</Link></div>
      </PageHeader>
      <PharmacyNav />
      <LiveRefresh topics={["pharmacy"]} branch={request.store.branchId} />
      <p className="text-sm text-muted-foreground">Asked by {request.by ?? "—"} on {dateTimeIn(request.createdAt, zone)}.{request.cancelReason && <span className="text-foreground"> Closed: {request.cancelReason}</span>}</p>
      <Section title={open ? "Give" : "Items"} note={open ? "The soonest to expire is filled in. Lower a quantity to give the rest later. It goes on the running bill." : undefined}>
        <ul className="divide-y">{request.lines.map((l) => (
          <li key={l.id} className="flex flex-wrap items-baseline gap-x-3 py-1.5"><span className="font-medium">{itemText(l.item)}</span>{l.prescriptionLine && <span className="text-muted-foreground">{doseText(l.prescriptionLine)}</span>}{(l.prescriptionLine?.stoppedAt || (l.prescriptionLine && l.prescriptionLine.prescription.status !== "ISSUED")) && <Badge variant="destructive">Stopped by the doctor</Badge>}<span className="ml-auto">asked {amount(l.quantity)}, given {amount(l.issuedQuantity)}, received {amount(l.receivedQuantity)} {l.item.unit}</span></li>
        ))}</ul>
        {choices && (
          <ActionForm keep key={request.version} action={actions.issueMedicines} hidden={{ id, version: request.version, requestKey: randomUUID() }} submit="Issue to the ward" className="flex flex-col items-start gap-3">
            <IssueLines
              storeId={request.storeId} checkers={choices.checkers} secondCheck={choices.secondCheck}
              lines={request.lines.filter((l) => l.left.gt(0) && !l.prescriptionLine?.stoppedAt).map((l) => ({ lineId: l.id, itemId: l.itemId, name: itemText(l.item), unit: l.item.unit, left: Number(l.left), item: choices.items.get(l.itemId) ?? null }))}
            />
          </ActionForm>
        )}
      </Section>
      {request.pharmacySales.length > 0 && <Section title="Given"><ul className="divide-y">{request.pharmacySales.map((s) => <li key={s.id} className="py-1.5"><Link className="underline" href={`/pharmacy/sales/${s.id}`}>{s.number}</Link> · {dateTimeIn(s.createdAt, zone)}: {s.pharmacySaleLines.map((l) => `${itemText(l.item)} ${amount(l.quantity)}, batch ${l.batch.batchNumber}`).join("; ")}</li>)}</ul></Section>}
      {open && <details className="text-sm"><summary className="cursor-pointer font-medium">{request.status === "REQUESTED" ? "Refuse this request" : "Give no more"}</summary><div className="mt-2"><ActionForm action={actions.closeRequest} hidden={{ id, version: request.version }} submit="Close request" variant="outline"><TextField label="Reason, which the ward sees" name="reason" required maxLength={300} /></ActionForm></div></details>}
    </>
  );
}
