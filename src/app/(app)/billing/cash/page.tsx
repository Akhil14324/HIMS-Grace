import { randomUUID } from "node:crypto";
import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import * as actions from "@/modules/billing/actions";
import { BillingNav } from "@/modules/billing/components/nav";
import { OpenCounterForm } from "@/modules/billing/components/open-counter";
import { ScrollTable } from "@/modules/billing/components/scroll-table";
import { rupees } from "@/modules/billing/money";
import { listCashEntries, listCounters, scroll, startOfDay } from "@/modules/billing/views";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { settingOf } from "@/modules/settings/service";

export const metadata: Metadata = { title: "Cash" };

export default async function CashPage() {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "payment", "read")) return <AccessDenied title="Cash" needs="Cash needs a role such as Cashier, Receptionist or Billing Head." />;
  const branch = await shownBranch(await branchesWith(actor, "payment", "read"));
  if (!branch) return <AccessDenied title="Cash" needs="No branch is open to you." />;
  const mayTake = permits(actor, "payment", "create", { branchId: branch.id });
  const from = startOfDay(branch.timezone);
  const [counters, totals, entries, categories] = await Promise.all([
    listCounters(actor, branch.id), scroll(actor, { branchId: branch.id, from, to: new Date(from.getTime() + 86_400_000) }), listCashEntries(actor, branch), settingOf("billing.cashCategories", { branchId: branch.id }),
  ]);
  const open = counters.rows.find((r) => r.mine && !r.closedAt);
  return (
    <>
      <PageHeader title="Cash" description={branch.name}><BillingNav actor={actor} /></PageHeader>
      <LiveRefresh topics={["billing"]} branch={branch.id} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {mayTake && (
          <Card>
            <CardHeader>
              <CardTitle>My counter</CardTitle>
              <CardDescription>{open ? `${open.counter}, open since ${dateTimeIn(open.createdAt, branch.timezone)}` : "Closed"}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4 text-sm">
              {!open ? <OpenCounterForm branchId={branch.id} /> : (
                <>
                  <p>Cash that should be in the drawer: <span className="font-semibold">{rupees(open.expected)}</span></p>
                  <ActionForm keep action={actions.addCashEntry} hidden={{ branchId: branch.id, requestKey: randomUUID() }} submit="Save" variant="outline" className="flex flex-wrap items-end gap-2 border-t pt-3">
                    <p className="basis-full font-medium">Other money, not a patient&apos;s bill</p>
                    <SelectField label="Direction" name="direction" defaultValue="out"><option value="out">Paid out</option><option value="in">Received</option></SelectField>
                    <SelectField label="Category" name="category" required>{categories.map((c) => <option key={c}>{c}</option>)}</SelectField>
                    <TextField label="Person" name="personName" maxLength={120} />
                    <TextField label="Amount (₹)" name="amount" inputMode="decimal" required className="w-28" />
                    <TextField label="Reason" name="reason" required maxLength={300} className="w-64 max-w-full" />
                  </ActionForm>
                  <ActionForm keep key={open.version} action={actions.closeCounter} hidden={{ id: open.id, version: open.version }} submit="Close counter" className="flex flex-wrap items-end gap-2 border-t pt-3">
                    <p className="basis-full font-medium">Close: count the drawer first</p>
                    <TextField label="Cash counted (₹)" name="countedCash" inputMode="decimal" required className="w-32" />
                    <TextField label="Handed to" name="handedTo" maxLength={120} />
                    <TextField label="Why it differs, if it does" name="note" maxLength={300} className="w-64 max-w-full" />
                  </ActionForm>
                </>
              )}
            </CardContent>
          </Card>
        )}
        <Card>
          <CardHeader><CardTitle>Today&apos;s collections</CardTitle><CardDescription>{counters.all ? "Everyone at this branch" : "Taken by you"}</CardDescription></CardHeader>
          <CardContent><ScrollTable scroll={totals} /></CardContent>
        </Card>
        {!!entries.length && (
          <Card>
            <CardHeader><CardTitle>Other money today</CardTitle></CardHeader>
            <CardContent>
              <ul className="divide-y text-sm" aria-label="Other money today">
                {entries.map((e) => (
                  <li key={e.id} className="flex flex-wrap justify-between gap-x-4 py-1.5">
                    <span className="min-w-0">{e.category}{e.personName ? ` · ${e.personName}` : ""} · {e.reason}{counters.all ? ` · ${e.session.cashier.name}` : ""}</span>
                    <span className="tabular-nums">{e.isIncome ? "In" : "Out"} {rupees(e.amount)}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>{counters.all ? "Counters" : "My earlier counters"}</CardTitle></CardHeader>
          <CardContent>
            <Table aria-label="Counters">
              <TableHeader><TableRow><TableHead>Counter</TableHead><TableHead>Opened</TableHead><TableHead>Closed</TableHead><TableHead className="text-right">Expected</TableHead><TableHead className="text-right">Counted</TableHead><TableHead>Difference</TableHead></TableRow></TableHeader>
              <TableBody>
                {counters.rows.map((c) => {
                  const difference = c.countedCash?.minus(c.expected);
                  return (
                    <TableRow key={c.id}>
                      <TableCell className="whitespace-normal">{c.counter} · {c.cashier.name}</TableCell>
                      <TableCell>{dateTimeIn(c.createdAt, branch.timezone)}</TableCell>
                      <TableCell>{c.closedAt ? `${dateTimeIn(c.closedAt, branch.timezone)}${c.handedTo ? ` · to ${c.handedTo}` : ""}` : <Badge variant="outline">Open</Badge>}</TableCell>
                      <TableCell className="text-right tabular-nums">{rupees(c.expected)}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.countedCash ? rupees(c.countedCash) : "—"}</TableCell>
                      <TableCell className="whitespace-normal">
                        {difference ? (difference.isZero() ? "Agrees" : `${rupees(difference.abs())} ${difference.lt(0) ? "short" : "over"} · ${c.note}`)
                          : c.mayClose && !c.mine ? (
                            <details><summary className="cursor-pointer underline">Close for them</summary>
                              <ActionForm keep action={actions.closeCounter} hidden={{ id: c.id, version: c.version }} submit="Close counter" variant="outline" className="mt-2 flex flex-wrap items-end gap-2">
                                <TextField label="Cash counted (₹)" name="countedCash" inputMode="decimal" required className="w-28" />
                                <TextField label="Handed to" name="handedTo" maxLength={120} className="w-32" />
                                <TextField label="Why it differs" name="note" maxLength={300} className="w-40" />
                              </ActionForm>
                            </details>
                          ) : "—"}
                      </TableCell>
                    </TableRow>
                  );
                })}
                {!counters.rows.length && <TableRow><TableCell colSpan={6} className="text-muted-foreground">No counter has been opened.</TableCell></TableRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
