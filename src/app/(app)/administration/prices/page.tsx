import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { Back, CheckField, ChooseForm, HospitalField, Pager, param, withParams } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireActor } from "@/modules/access/current";
import { hospitalsWith, permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { rupees } from "@/modules/billing/money";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/pricing/actions";
import { browsePrices, listPriceLists, priceHistory } from "@/modules/pricing/admin";

export const metadata: Metadata = { title: "Prices" };
const PATH = "/administration/prices";

export default async function PricesPage({ searchParams }: PageProps<"/administration/prices">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "price", "update")) return <AccessDenied title="Prices" needs="Prices are changed by a Billing Head, a Hospital Admin or a Super Admin." />;
  const raw = await searchParams;
  const hospitals = await hospitalsWith(actor, "price", "update");
  const hospital = hospitals.find((h) => h.id === param(raw, "hospital")) ?? hospitals[0];
  if (!hospital) return <AccessDenied title="Prices" needs="No hospital you may price for is switched on." />;
  const lists = await listPriceLists(actor, hospital.id);
  const list = lists.find((l) => l.id === param(raw, "list")) ?? lists[0];
  const branch = hospital.branches.find((b) => b.id === param(raw, "branch"));
  const packages = param(raw, "of") === "packages";
  const missing = param(raw, "missing") === "on";
  const q = param(raw, "q");
  const keep = { hospital: hospital.id, list: list.id, branch: branch?.id ?? "", of: packages ? "packages" : "", missing: missing ? "on" : "", q };
  const thing = param(raw, "history");
  const [found, history] = await Promise.all([
    browsePrices(actor, { listId: list.id, branchId: branch?.id, packages, q, missing, page: Number(param(raw, "page")) }),
    thing ? priceHistory(actor, list.id, thing) : [],
  ]);
  const now = new Date();
  const here = { ...keep, page: String(found.page) };
  const time = (at: Date) => dateTimeIn(at, hospital.timezone);

  return (
    <>
      <PageHeader title="Prices" description="A new price ends the old one. Bills already made keep the price they were made with."><Back /></PageHeader>
      <Card>
        <CardHeader>
          <CardTitle>{list.name}{list.isActive ? "" : " (switched off)"}</CardTitle>
          <CardDescription>
            {list.isStandard ? "Used whenever a payer has no list, or no price in it." : list.payers.length ? `Used for ${list.payers.map((p) => p.name).join(", ")}.` : "No payer uses this list yet."}
            {" "}{branch ? `Prices only for ${branch.name}. Where one is empty, the hospital's price applies.` : "Prices for the whole hospital."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ChooseForm>
            <HospitalField hospitals={hospitals} value={hospital.id} />
            <SelectField label="Price list" name="list" defaultValue={list.id} key={list.id}>{lists.map((l) => <option key={l.id} value={l.id}>{l.name}{l.isActive ? "" : " (off)"}</option>)}</SelectField>
            <SelectField label="For" name="branch" defaultValue={branch?.id ?? ""} key={`b${branch?.id}`}>
              <option value="">The whole hospital</option>
              {hospital.branches.map((b) => <option key={b.id} value={b.id}>Only {b.name}</option>)}
            </SelectField>
            <SelectField label="Show" name="of" defaultValue={packages ? "packages" : ""} key={`p${packages}`}>
              <option value="">Services</option>
              <option value="packages">Packages</option>
            </SelectField>
            <TextField label="Name or code" name="q" defaultValue={q} key={`q${q}`} />
            <CheckField label="Only without a price" name="missing" defaultChecked={missing} key={`m${missing}`} />
          </ChooseForm>

          {thing && (
            <div className="rounded-md border p-3 text-sm">
              <p className="font-medium">Price history{history[0] ? `: ${history[0].service?.name ?? history[0].package?.name}` : ""} <Link className="font-normal underline" href={withParams(PATH, here)}>Hide</Link></p>
              <ul className="divide-y" aria-label="Price history">
                {history.map((h) => (
                  <li key={h.id} className="py-1">
                    {rupees(h.amount)} · {h.branch?.name ?? "whole hospital"} · {h.withdrawn ? `planned for ${time(h.effectiveFrom)}, replaced or taken back` : `from ${time(h.effectiveFrom)}${h.effectiveTo ? ` until ${time(h.effectiveTo)}` : ""}`} · {h.by ?? "set up with the system"}
                    {!h.withdrawn && h.effectiveFrom <= now && (!h.effectiveTo || h.effectiveTo > now) && <ActionForm action={actions.endPrice} hidden={{ id: h.id }} submit="Remove this price" variant="outline" />}
                  </li>
                ))}
                {!history.length && <li className="py-1 text-muted-foreground">No price has been set in this list.</li>}
              </ul>
            </div>
          )}

          <Table aria-label="Prices">
            <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead className="text-right">Price now</TableHead><TableHead>Change</TableHead></TableRow></TableHeader>
            <TableBody>
              {found.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono text-xs">{r.code}</TableCell>
                  <TableCell className="min-w-40 whitespace-normal">
                    {r.name}
                    {r.next && (
                      <span className="mt-1 flex flex-wrap items-center gap-2 text-muted-foreground">
                        {rupees(r.next.amount)} from {time(r.next.effectiveFrom)}
                        <ActionForm action={actions.endPrice} hidden={{ id: r.next.id }} submit="Take back" variant="outline" />
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.now ? rupees(r.now.amount) : <span className="text-muted-foreground">No price</span>}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-end gap-3">
                      <ActionForm keep="until-saved" action={actions.setPrice} hidden={{ listId: list.id, branchId: branch?.id ?? "", thingId: r.id }} submit="Save" variant="outline">
                        <TextField label="New price" name="amount" inputMode="decimal" required maxLength={16} className="w-28" aria-label={`New price of ${r.name}`} />
                        <TextField label="From (empty: now)" name="from" type="date" className="w-36" aria-label={`Date the new price of ${r.name} starts`} />
                      </ActionForm>
                      <Link className="pb-1 underline" href={withParams(PATH, here, { history: r.id })}>History</Link>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {!found.rows.length && <TableRow><TableCell colSpan={4} className="text-muted-foreground">Nothing matches.</TableCell></TableRow>}
            </TableBody>
          </Table>
          <Pager page={found.page} pages={found.pages} total={found.total} noun={packages ? "packages" : "services"} href={(page) => withParams(PATH, keep, { page })} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Copy a list, or raise its prices</CardTitle>
          <CardDescription>Choose the same list twice to raise or lower all of its prices. Doctors&apos; fees are not copied.</CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm keep action={actions.copyPrices} submit="Copy prices" className="flex flex-wrap items-end gap-3">
            <SelectField label="Take today's prices of" name="sourceId" defaultValue={list.id}>{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</SelectField>
            <SelectField label="Put them in" name="targetId" defaultValue={list.id}>{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</SelectField>
            <TextField label="Change by %" name="percent" inputMode="decimal" defaultValue="0" maxLength={7} className="w-24" />
            <TextField label="From (empty: now)" name="from" type="date" className="w-36" />
            <CheckField label="Round to whole rupees" name="rounded" defaultChecked />
          </ActionForm>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Price lists</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3">
          <ul className="divide-y text-sm" aria-label="Price lists">
            {lists.map((l) => (
              <li key={l.id} className="py-2">
                <ActionForm keep action={actions.updatePriceList} hidden={{ id: l.id }} submit="Save" variant="outline">
                  <TextField label={`Name of ${l.code}`} name="name" required maxLength={120} defaultValue={l.name} className="w-64 max-w-full" />
                  {l.isStandard ? <input type="hidden" name="isActive" value="on" /> : <CheckField label="In use" name="isActive" defaultChecked={l.isActive} key={String(l.isActive)} />}
                  {l.isStandard && <span className="pb-2 text-muted-foreground">Standard list</span>}
                </ActionForm>
              </li>
            ))}
          </ul>
          <details>
            <summary className="w-fit cursor-pointer text-sm underline">Add a price list</summary>
            <div className="mt-3">
              <ActionForm keep="until-saved" action={actions.createPriceList} hidden={{ hospitalId: hospital.id }} submit="Add price list">
                <TextField label="Code" name="code" required maxLength={20} />
                <TextField label="Name" name="name" required maxLength={120} />
              </ActionForm>
            </div>
          </details>
        </CardContent>
      </Card>
    </>
  );
}
