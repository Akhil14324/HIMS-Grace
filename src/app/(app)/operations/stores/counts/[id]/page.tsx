import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied as Refused, permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/stores/actions";
import { Decide, Empty, here, NoBuying, one, Pager, Section, Status, StoresNav } from "@/modules/stores/components/parts";
import { amount, COUNT_LABEL, expiryText, itemText } from "@/modules/stores/policy";
import { getCount, listCategories } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Stock count" };

export default async function CountPage({ params, searchParams }: PageProps<"/operations/stores/counts/[id]">) {
  await requireUser();
  const { actor, sees, buys } = await here();
  if (!sees || !buys) return <NoBuying title="Stock count" />;
  const { id } = await params, asked = await searchParams, categoryId = one(asked.category) ?? "";
  const [count, categories] = await Promise.all([getCount(actor, id, { page: one(asked.page), categoryId }).catch((e) => { if (e instanceof Invalid || e instanceof Refused) return null; throw e; }), listCategories(actor)]);
  if (!count) return <AccessDenied title="Stock count" needs="This count does not exist, or it is of a store that is not open to you." />;
  const open = count.status === "DRAFT" && permits(actor, "stock", "update"), done = new Map(count.counted.map((c) => [c.batchId, c])), differs = count.counted.filter((l) => !l.counted.eq(l.expected));
  return (
    <>
      <PageHeader title={`Count ${count.number}`} description={`${count.storeName} · ${count.counted.length} of ${count.total} batches counted`}><Status value={count.status} labels={COUNT_LABEL} /></PageHeader>
      <StoresNav actor={actor} />
      <p className="text-sm text-muted-foreground">Started by {count.by ?? "—"} on {dateTimeIn(count.createdAt, count.zone)}.{count.approvedAt && ` Approved by ${count.approvedBy} on ${dateTimeIn(count.approvedAt, count.zone)}.`}{count.note && <span className="text-foreground"> {count.note}</span>}</p>
      {count.status === "SUBMITTED" && permits(actor, "stock", "approve") && count.createdById !== actor.userId && count.updatedById !== actor.userId && (
        <Section title="Your decision" note={`${differs.length} batches differ, worth ${rupees(count.difference)} at cost.`}><Decide action={actions.decideCount} id={id} version={count.version} reason="note" /></Section>
      )}
      {open && (
        <>
          <form className="flex flex-wrap items-end gap-2"><SelectField label="Category" name="category" defaultValue={categoryId}><option value="">All</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</SelectField><Button type="submit" size="sm" variant="outline">Show</Button></form>
          <Section title="On the shelf" note="Fill in what you counted. Leave a box empty to count it later. Save each page before the next.">
            {count.balances.length ? (
              <ActionForm keep key={`${count.version}:${count.page}:${categoryId}`} action={actions.saveCount} hidden={{ id, version: count.version }} submit="Save this page" className="flex flex-col items-start gap-3">
                <Table>
                  <TableHeader><TableRow><TableHead>Item</TableHead><TableHead>Batch</TableHead><TableHead>Expiry</TableHead><TableHead className="text-right">In the system</TableHead><TableHead>Counted</TableHead><TableHead>Why it differs</TableHead></TableRow></TableHeader>
                  <TableBody>{count.balances.map((b) => {
                    const line = done.get(b.batchId), name = `${itemText(b.batch.item)}, ${b.batch.batchNumber}`;
                    return (
                      <TableRow key={b.id}><TableCell>{itemText(b.batch.item)}</TableCell><TableCell>{b.batch.batchNumber}<input type="hidden" name="batchId" value={b.batchId} /></TableCell><TableCell>{expiryText(b.batch.expiry)}</TableCell><TableCell className="text-right">{amount(b.quantity)} {b.batch.item.unit}</TableCell>
                        <TableCell><Input name="counted" aria-label={`Counted, ${name}`} inputMode="decimal" defaultValue={line ? String(line.counted) : ""} className="w-24 text-right" /></TableCell><TableCell><Input name="reason" aria-label={`Why it differs, ${name}`} maxLength={200} defaultValue={line?.reason ?? ""} className="w-48" /></TableCell></TableRow>
                    );
                  })}</TableBody>
                </Table>
              </ActionForm>
            ) : <Empty>This store holds nothing here.</Empty>}
            <Pager page={count.page} more={count.more} href={(p) => `/operations/stores/counts/${id}?category=${categoryId}&page=${p}`} />
          </Section>
          <ActionForm key={count.version} action={actions.saveCount} hidden={{ id, version: count.version, step: "submit" }} submit="Finish and send for approval"><TextField label="Note" name="note" maxLength={300} className="w-64" /></ActionForm>
        </>
      )}
      {(!open || differs.length > 0) && (
        <Section title={open ? "Differences so far" : "Counted"} note={`Worth ${rupees(count.difference)} at cost.`}>
          <Table>
            <TableHeader><TableRow><TableHead>Item</TableHead><TableHead>Batch</TableHead><TableHead className="text-right">In the system</TableHead><TableHead className="text-right">Counted</TableHead><TableHead className="text-right">Difference</TableHead><TableHead>Why</TableHead></TableRow></TableHeader>
            <TableBody>{(open ? differs : count.counted).map((l) => <TableRow key={l.id}><TableCell>{itemText(l.batch.item)}</TableCell><TableCell>{l.batch.batchNumber}</TableCell><TableCell className="text-right">{amount(l.expected)}</TableCell><TableCell className="text-right">{amount(l.counted)}</TableCell><TableCell className="text-right">{amount(l.counted.minus(l.expected))}</TableCell><TableCell className="whitespace-normal">{l.reason}</TableCell></TableRow>)}</TableBody>
          </Table>
        </Section>
      )}
    </>
  );
}
