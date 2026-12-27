import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { Back, CheckField, ChooseForm, param } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import * as actions from "@/modules/catalogue/actions";
import { listSurgeries } from "@/modules/catalogue/surgeries";
import { requireUser } from "@/modules/identity/service";
import { ANAESTHESIA_LABEL } from "@/modules/theatre/policy";

export const metadata: Metadata = { title: "Surgeries" };

type Row = Awaited<ReturnType<typeof listSurgeries>>["rows"][number];

const Fields = ({ of }: { of?: Row }) => (
  <>
    <TextField label="Name" name="name" required maxLength={120} defaultValue={of?.name} className="w-72 max-w-full" />
    <TextField label="Usual length in minutes" name="minutes" type="number" min={5} max={1440} required defaultValue={of?.surgery?.minutes ?? 60} className="w-44" />
    <SelectField label="Usual anaesthesia" name="anaesthesia" defaultValue={of?.surgery?.anaesthesia ?? "GENERAL"}>{Object.entries(ANAESTHESIA_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectField>
  </>
);

export default async function SurgeriesPage({ searchParams }: PageProps<"/administration/surgeries">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "catalogue", "create")) return <AccessDenied title="Surgeries" needs="Surgeries are set up by a Super Admin. A Hospital Admin may look at them." />;
  const q = param(await searchParams, "q").slice(0, 80);
  const { rows, total } = await listSurgeries(actor, q);
  const edit = permits(actor, "catalogue", "update", {}), prices = permits(actor, "price", "update");
  return (
    <>
      <PageHeader title="Surgeries" description="Any department can add its own. Doctors choose from this list when they book the theatre."><Back /></PageHeader>
      {edit ? (
        <Card>
          <CardHeader><CardTitle>New surgery</CardTitle></CardHeader>
          <CardContent>
            <ActionForm action={actions.addSurgery} submit="Add surgery" keep="until-saved" className="flex flex-wrap items-end gap-3">
              <TextField label="Code" name="code" required maxLength={20} placeholder="SUR-CATARACT" className="w-40" />
              <Fields />
            </ActionForm>
          </CardContent>
        </Card>
      ) : <p className="text-sm text-muted-foreground">Surgeries are shared by every hospital, so only a Super Admin changes them.</p>}
      <ChooseForm submit="Find"><TextField label="Name or code" name="q" defaultValue={q} key={q} className="w-72 max-w-full" /></ChooseForm>
      <Card>
        <CardHeader><CardTitle>Surgeries ({total})</CardTitle>{total > rows.length && <CardDescription>The first {rows.length} are shown. Search for the others.</CardDescription>}</CardHeader>
        <CardContent>
          <ul className="divide-y text-sm" aria-label="Surgeries">
            {rows.map((s) => (
              <li key={s.id} className="flex flex-col gap-1 py-2">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{s.name}</span><span className="text-muted-foreground">{s.code}{s.surgery && ` · ${s.surgery.minutes} minutes · ${ANAESTHESIA_LABEL[s.surgery.anaesthesia].toLowerCase()} anaesthesia`}</span>
                  {!s.surgery ? <Badge variant="outline">Not bookable yet</Badge> : !(s.isActive && s.surgery.isActive) && <Badge variant="outline">Switched off</Badge>}
                  {!s.priced && <Badge variant="destructive">No price</Badge>}
                  {prices && <Link className="underline" href={`/administration/prices?q=${encodeURIComponent(s.code)}`}>{s.priced ? "Price" : "Set the price"}</Link>}
                </p>
                {edit && (
                  <details><summary className="w-fit cursor-pointer underline">Change {s.name}</summary>
                    <ActionForm keep key={s.surgery?.version ?? 0} action={actions.updateSurgery} hidden={{ serviceId: s.id, version: s.surgery?.version ?? 0 }} submit="Save" variant="outline" className="mt-2 flex flex-wrap items-end gap-3">
                      <Fields of={s} />
                      <CheckField label="Can be booked" name="isActive" defaultChecked={s.surgery?.isActive ?? true} />
                    </ActionForm></details>
                )}
              </li>
            ))}
            {!rows.length && <li className="py-2 text-muted-foreground">Nothing matches.</li>}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
