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
import { hospitalsWith, permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/organization/actions";
import { listBeds, listBedTypes } from "@/modules/organization/beds";

export const metadata: Metadata = { title: "Beds" };

export default async function BedsPage({ searchParams }: PageProps<"/administration/beds">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "organisation", "create")) return <AccessDenied title="Beds" needs="Beds are set up by a Hospital Admin or a Super Admin." />;
  const raw = await searchParams;
  const hospitals = await hospitalsWith(actor, "organisation", "update");
  const places = hospitals.flatMap((h) => h.branches.map((b) => ({ ...b, hospital: h })));
  const branch = places.find((b) => b.id === param(raw, "branch")) ?? places[0];
  if (!branch) return <AccessDenied title="Beds" needs="No branch you administer is switched on." />;
  const [types, { beds, wards }] = await Promise.all([listBedTypes(actor, branch.hospital.id), listBeds(actor, branch.id)]);
  const open = types.filter((t) => t.isActive);
  const wardField = (value?: string) => <SelectField label="Ward or room" name="locationId" defaultValue={value}>{wards.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</SelectField>;
  const typeField = (value?: string) => <SelectField label="Bed type" name="bedTypeId" defaultValue={value}>{open.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>;
  const groups = [...Map.groupBy(beds, (b) => b.location.name)];

  return (
    <>
      <PageHeader title="Beds" description="Bed types belong to the hospital, beds to a branch."><Back /></PageHeader>
      {places.length > 1 && (
        <ChooseForm><SelectField label="Branch" name="branch" defaultValue={branch.id} key={branch.id}>{places.map((b) => <option key={b.id} value={b.id}>{b.hospital.name}: {b.name}</option>)}</SelectField></ChooseForm>
      )}
      <Card>
        <CardHeader><CardTitle>Beds of {branch.name} ({beds.filter((b) => b.isActive).length})</CardTitle><CardDescription>Cleaning, reserving and moving patients are done on the bed board.</CardDescription></CardHeader>
        <CardContent className="flex flex-col gap-4 text-sm">
          {wards.length && open.length ? (
            <ActionForm keep="until-saved" action={actions.createBed} hidden={{ branchId: branch.id }} submit="Add bed" className="flex flex-wrap items-end gap-3">
              <TextField label="Bed code" name="code" required maxLength={20} />{wardField()}{typeField()}
            </ActionForm>
          ) : (
            <p>First add {!open.length ? "a bed type below" : <>a ward or room on the <Link className="underline" href={`/administration/organisation/branches/${branch.id}`}>branch page</Link></>}.</p>
          )}
          {groups.map(([ward, own]) => (
            <section key={ward} aria-label={ward}>
              <h2 className="font-medium">{ward}</h2>
              <ul className="divide-y">
                {own.map((b) => (
                  <li key={b.id} className="py-1">
                    <details>
                      <summary className="cursor-pointer">{b.code} · {b.bedType.name}{b.occupied && " · occupied"}{!b.isActive && " · switched off"}</summary>
                      {b.occupied ? <p className="py-1 text-muted-foreground">A patient is in this bed, so it cannot be moved or switched off now.</p> : (
                        <ActionForm keep action={actions.updateBed} hidden={{ id: b.id, version: b.version }} submit="Save" variant="outline" className="my-2 flex flex-wrap items-end gap-3">
                          {wardField(b.locationId)}{typeField(b.bedTypeId)}<CheckField label="In use" name="isActive" defaultChecked={b.isActive} />
                        </ActionForm>
                      )}
                    </details>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {!beds.length && <p className="text-muted-foreground">No beds yet.</p>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Bed types of {branch.hospital.name}</CardTitle><CardDescription>Each service listed is charged for every day in the bed, at its price.</CardDescription></CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <ul className="divide-y" aria-label="Bed types">
            {types.map((t) => (
              <li key={t.id} className="flex flex-col gap-2 py-3">
                <span className="flex flex-wrap items-center gap-2"><span className="font-medium">{t.name}</span><span className="font-mono text-xs">{t.code}</span>{t.isCritical && <Badge variant="outline">Critical care</Badge>}{!t.isActive && <Badge variant="outline">Switched off</Badge>}<span className="text-muted-foreground">{t._count.beds} beds</span></span>
                {t.bedTypeCharges.map((c) => (
                  <span key={c.id} className="flex flex-wrap items-center gap-2">Each day: {c.service.name} ({c.service.code}) <ActionForm action={actions.setBedCharge} hidden={{ bedTypeId: t.id, serviceCode: c.service.code, active: "false" }} submit="Remove" variant="outline" /></span>
                ))}
                {!t.bedTypeCharges.length && <span className="text-muted-foreground">Nothing is charged for a day in this bed.</span>}
                <details>
                  <summary className="w-fit cursor-pointer underline">Change</summary>
                  <div className="mt-2 flex flex-col gap-3">
                    <ActionForm keep="until-saved" action={actions.setBedCharge} hidden={{ bedTypeId: t.id, active: "true" }} submit="Add daily charge" variant="outline"><TextField label="Service code" name="serviceCode" required maxLength={20} /></ActionForm>
                    <ActionForm keep action={actions.updateBedType} hidden={{ id: t.id, version: t.version }} submit="Save" variant="outline">
                      <TextField label="Name" name="name" required maxLength={120} defaultValue={t.name} />
                      <CheckField label="Critical care" name="isCritical" defaultChecked={t.isCritical} />
                      <CheckField label="In use" name="isActive" defaultChecked={t.isActive} />
                    </ActionForm>
                  </div>
                </details>
              </li>
            ))}
          </ul>
          <details open={!types.length}>
            <summary className="w-fit cursor-pointer underline">Add a bed type</summary>
            <ActionForm keep="until-saved" action={actions.createBedType} hidden={{ hospitalId: branch.hospital.id }} submit="Add bed type" className="mt-2 flex flex-wrap items-end gap-3">
              <TextField label="Code" name="code" required maxLength={20} /><TextField label="Name" name="name" required maxLength={120} /><CheckField label="Critical care" name="isCritical" />
            </ActionForm>
          </details>
        </CardContent>
      </Card>
    </>
  );
}
