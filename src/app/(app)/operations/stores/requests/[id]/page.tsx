import { randomUUID } from "node:crypto";
import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/stores/actions";
import { BatchSelect } from "@/modules/stores/components/batch-select";
import { here, NoStores, Section, Status, StoresNav } from "@/modules/stores/components/parts";
import { amount, itemText, REQUEST_LABEL, share } from "@/modules/stores/policy";
import { batchesFor, getRequest } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Stock request" };

export default async function RequestPage({ params }: PageProps<"/operations/stores/requests/[id]">) {
  await requireUser();
  const { actor, sees } = await here();
  if (!sees) return <NoStores title="Stock request" />;
  const request = await getRequest(actor, (await params).id);
  if (!request) return <AccessDenied title="Stock request" needs="This request does not exist, or it is not between stores open to you." />;
  const open = request.status === "REQUESTED" || request.status === "PART_ISSUED", lines = request.stockRequestLines;
  const batches = open && request.mayIssue ? await batchesFor(actor, request.fromStoreId, lines.map((l) => l.itemId)) : null;
  return (
    <>
      <PageHeader title={`Request ${request.number}`} description={`${request.toStore.name} asks ${request.fromStore.name}`}><Status value={request.status} labels={REQUEST_LABEL} /></PageHeader>
      <StoresNav actor={actor} />
      <LiveRefresh topics={["stock"]} branch={request.toStore.branchId} />
      <p className="text-sm text-muted-foreground">Asked by {request.by ?? "—"} on {dateTimeIn(request.createdAt, request.toStore.branch.timezone)}.{request.note && <span className="text-foreground"> {request.note}</span>}</p>
      <Section title="Items" note={batches ? "The soonest to expire is filled in. Change the batch or quantity to give less." : undefined}>
        <ActionFormOrPlain issue={!!batches} id={request.id} version={request.version}>
          <Table>
            <TableHeader><TableRow><TableHead>Item</TableHead><TableHead className="text-right">Asked</TableHead><TableHead className="text-right">Given</TableHead>{batches && <TableHead>Give now</TableHead>}</TableRow></TableHeader>
            <TableBody>{lines.map((l) => {
              const left = Number(l.quantity.minus(l.issuedQuantity)), here = batches?.get(l.itemId) ?? [], picks = share(here, left);
              return (
                <TableRow key={l.id}>
                  <TableCell>{itemText(l.item)}</TableCell><TableCell className="text-right">{amount(l.quantity)} {l.item.unit}</TableCell><TableCell className="text-right">{amount(l.issuedQuantity)}</TableCell>
                  {batches && <TableCell>{left <= 0 ? "Complete" : !picks.length ? <span className="text-destructive">None in this store</span> : (
                    <div className="flex flex-col gap-1">{picks.map((p, i) => (
                      <span key={p.batch.batchId} className="flex gap-2"><input type="hidden" name="lineId" value={l.id} /><BatchSelect name="batchId" label={`Batch ${i + 1} of ${itemText(l.item)}`} batches={here} defaultValue={p.batch.batchId} /><Input name="quantity" aria-label={`Quantity ${i + 1} of ${itemText(l.item)}`} inputMode="decimal" defaultValue={p.quantity} className="w-20 text-right" /></span>
                    ))}</div>
                  )}</TableCell>}
                </TableRow>
              );
            })}</TableBody>
          </Table>
        </ActionFormOrPlain>
      </Section>
      {open && request.mayClose && <ActionForm action={actions.closeRequest} hidden={{ id: request.id, version: request.version }} submit={request.status === "REQUESTED" ? "Withdraw request" : "Give no more"} variant="outline" />}
    </>
  );
}

const ActionFormOrPlain = ({ issue, id, version, children }: { issue: boolean; id: string; version: number; children: React.ReactNode }) =>
  issue ? <ActionForm keep key={version} action={actions.issueRequest} hidden={{ id, version, requestKey: randomUUID() }} submit="Issue" className="flex flex-col items-start gap-3">{children}</ActionForm> : children;
