import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { Back, ChooseForm, Pager, param, withParams } from "@/components/shared/admin";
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
import { browseFees, FEE_KINDS, FEE_LABEL, feeHistory, listPriceLists } from "@/modules/pricing/admin";

export const metadata: Metadata = { title: "Doctors' fees" };
const PATH = "/administration/fees";

export default async function FeesPage({ searchParams }: PageProps<"/administration/fees">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "price", "update")) return <AccessDenied title="Doctors' fees and shares" needs="Fees are changed by a Billing Head, a Hospital Admin or a Super Admin." />;
  const raw = await searchParams;
  const hospitals = await hospitalsWith(actor, "price", "update");
  const places = hospitals.flatMap((h) => h.branches.map((b) => ({ ...b, hospital: h })));
  const branch = places.find((b) => b.id === param(raw, "branch")) ?? places[0];
  if (!branch) return <AccessDenied title="Doctors' fees and shares" needs="No branch you may price for is switched on." />;
  const lists = await listPriceLists(actor, branch.hospital.id);
  const list = lists.find((l) => l.id === param(raw, "list")) ?? lists[0];
  const q = param(raw, "q");
  const keep = { branch: branch.id, list: list.id, q };
  const found = await browseFees(actor, { listId: list.id, branchId: branch.id, q, page: Number(param(raw, "page")) });
  const doctor = found.rows.find((d) => d.id === param(raw, "doctor"));
  const history = doctor && param(raw, "history") ? await feeHistory(actor, { listId: list.id, branchId: branch.id, doctorId: doctor.id }) : null;
  const here = { ...keep, page: String(found.page) };
  const time = (at: Date) => dateTimeIn(at, branch.timezone);

  return (
    <>
      <PageHeader title="Doctors' fees and shares" description="The fee for each kind of visit, and the part of it that is the doctor's."><Back /></PageHeader>
      <ChooseForm>
        <SelectField label="Branch" name="branch" defaultValue={branch.id} key={branch.id}>{places.map((b) => <option key={b.id} value={b.id}>{b.hospital.name}: {b.name}</option>)}</SelectField>
        <SelectField label="Price list" name="list" defaultValue={list.id} key={list.id}>{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</SelectField>
        <TextField label="Doctor's name or employee ID" name="q" defaultValue={q} key={`q${q}`} />
      </ChooseForm>

      {doctor && (
        <Card>
          <CardHeader>
            <CardTitle>{doctor.name}</CardTitle>
            <CardDescription>{list.name}, {branch.name}. A kind of visit left empty keeps its fee.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 text-sm">
            <ActionForm keep key={doctor.id} action={actions.setFees} hidden={{ listId: list.id, branchId: branch.id, doctorId: doctor.id }} submit="Save fees" className="flex flex-col items-start gap-3">
              {doctor.fees.map((f) => (
                <fieldset key={`${f.kind}${f.now?.id}`} className="flex flex-wrap items-end gap-3">
                  <legend className="sr-only">{FEE_LABEL[f.kind]}</legend>
                  <span className="w-36 pb-2 font-medium">{FEE_LABEL[f.kind]}</span>
                  <TextField label="Fee (₹)" name={`amount.${f.kind}`} inputMode="decimal" maxLength={16} defaultValue={f.now?.amount.toFixed(2) ?? ""} className="w-28" aria-label={`${FEE_LABEL[f.kind]} fee`} />
                  <TextField label="Doctor's share %" name={`share.${f.kind}`} inputMode="decimal" maxLength={6} defaultValue={f.now?.sharePercent.toString() ?? ""} className="w-28" aria-label={`${FEE_LABEL[f.kind]} share`} />
                  {f.next && <span className="pb-2 text-muted-foreground">{rupees(f.next.amount)}, {f.next.sharePercent.toString()}% from {time(f.next.effectiveFrom)}</span>}
                </fieldset>
              ))}
              <TextField label="From (empty means now)" name="from" type="date" />
            </ActionForm>
            {history ? (
              <ul className="divide-y rounded-md border px-3" aria-label="Fee history">
                {history.map((h) => <li key={h.id} className="py-1">{FEE_LABEL[h.kind]} · {rupees(h.amount)} · {h.sharePercent.toString()}% · {h.withdrawn ? "replaced before it began" : `from ${time(h.effectiveFrom)}${h.effectiveTo ? ` until ${time(h.effectiveTo)}` : ""}`}</li>)}
                {!history.length && <li className="py-1 text-muted-foreground">No fee has been set.</li>}
              </ul>
            ) : <Link className="w-fit underline" href={withParams(PATH, here, { doctor: doctor.id, history: "on" })}>History</Link>}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{list.name}, {branch.name}</CardTitle>
          <CardDescription>{list.isStandard ? "Used unless the payer's own list has a fee." : "Where a fee is empty, the standard list applies."}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Table aria-label="Doctors' fees">
            <TableHeader><TableRow><TableHead>Doctor</TableHead>{FEE_KINDS.map((k) => <TableHead key={k} className="text-right">{FEE_LABEL[k]}</TableHead>)}<TableHead><span className="sr-only">Change</span></TableHead></TableRow></TableHeader>
            <TableBody>
              {found.rows.map((d) => (
                <TableRow key={d.id}>
                  <TableCell>{d.name}<span className="block text-xs text-muted-foreground">{d.employeeId}</span></TableCell>
                  {d.fees.map((f) => <TableCell key={f.kind} className="text-right tabular-nums">{f.now ? <>{rupees(f.now.amount)}<span className="block text-xs text-muted-foreground">share {f.now.sharePercent.toString()}%</span></> : "—"}</TableCell>)}
                  <TableCell><Link className="underline" href={withParams(PATH, here, { doctor: d.id })} aria-label={`Change the fees of ${d.name}`}>Change</Link></TableCell>
                </TableRow>
              ))}
              {!found.rows.length && <TableRow><TableCell colSpan={7} className="text-muted-foreground">No doctor works at this branch, or none matches.</TableCell></TableRow>}
            </TableBody>
          </Table>
          <Pager page={found.page} pages={found.pages} total={found.total} noun="doctors" href={(page) => withParams(PATH, keep, { page })} />
        </CardContent>
      </Card>
    </>
  );
}
