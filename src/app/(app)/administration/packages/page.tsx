import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { Back, CheckField, ChooseForm, HospitalField, param, withParams } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { hospitalsWith, permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { rupees } from "@/modules/billing/money";
import * as actions from "@/modules/pricing/actions";
import { HEADINGS, listPackages, PACKAGE_KINDS, PACKAGE_STARTS } from "@/modules/pricing/payers";
import { words } from "@/modules/settings/catalogue";

export const metadata: Metadata = { title: "Packages" };

type Package = Awaited<ReturnType<typeof listPackages>>[number];

function PackageFields({ of }: { of?: Package }) {
  return (
    <>
      <TextField label="Name" name="name" required maxLength={120} defaultValue={of?.name} className="w-72 max-w-full" />
      <SelectField label="Kind" name="kind" defaultValue={of?.kind ?? "TESTS"}>{Object.entries(PACKAGE_KINDS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectField>
      <TextField label="Days covered (empty: no limit)" name="days" type="number" min={1} max={365} defaultValue={of?.days ?? ""} />
      <SelectField label="Days counted from" name="countFrom" defaultValue={of?.countFrom ?? "ADMISSION"}>{Object.entries(PACKAGE_STARTS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectField>
    </>
  );
}

export default async function PackagesPage({ searchParams }: PageProps<"/administration/packages">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "price", "update")) return <AccessDenied title="Packages" needs="Packages are changed by a Billing Head, a Hospital Admin or a Super Admin." />;
  const raw = await searchParams;
  const hospitals = await hospitalsWith(actor, "price", "update");
  const hospital = hospitals.find((h) => h.id === param(raw, "hospital")) ?? hospitals[0];
  if (!hospital) return <AccessDenied title="Packages" needs="No hospital you administer is switched on." />;
  const packages = await listPackages(actor, hospital.id);
  return (
    <>
      <PageHeader title="Packages" description="One price for several things. What is not covered is charged as usual."><Back /></PageHeader>
      {hospitals.length > 1 && <ChooseForm><HospitalField hospitals={hospitals} value={hospital.id} /></ChooseForm>}
      {packages.map((p) => (
        <Card key={p.id}>
          <CardHeader>
            <CardTitle>{p.name} <span className="font-mono text-xs font-normal">{p.code}</span>{!p.isActive && <Badge variant="outline" className="ml-2">Switched off</Badge>}</CardTitle>
            <CardDescription>
              {PACKAGE_KINDS[p.kind]}{p.days ? ` · ${p.days} days from ${PACKAGE_STARTS[p.countFrom].toLowerCase()}` : ""} · <Link className="underline" href={withParams("/administration/prices", { hospital: hospital.id, of: "packages", q: p.code })}>Price</Link>
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <ul className="divide-y" aria-label={`Covered by ${p.name}`}>
              {p.packageItems.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                  <span>
                    {i.service?.name ?? i.item?.name ?? `Everything under ${words(i.heading!)}`}
                    {i.maxQuantity && ` · up to ${i.maxQuantity.toString()}`}{i.maxAmount && ` · up to ${rupees(i.maxAmount)}`}
                  </span>
                  <ActionForm action={actions.removePackageItem} hidden={{ id: i.id }} submit="Remove" variant="outline" />
                </li>
              ))}
              {!p.packageItems.length && <li className="py-1 text-muted-foreground">Covers nothing yet.</li>}
            </ul>
            <details>
              <summary className="w-fit cursor-pointer underline">Cover something more</summary>
              <ActionForm keep="until-saved" action={actions.addPackageItem} hidden={{ packageId: p.id }} submit="Add" className="mt-2 flex flex-wrap items-end gap-3">
                <TextField label="Service or item code" name="code" maxLength={20} />
                <SelectField label="or a whole bill heading" name="heading" defaultValue=""><option value="">—</option>{HEADINGS.map((h) => <option key={h} value={h}>{words(h)}</option>)}</SelectField>
                <TextField label="Most covered (quantity)" name="maxQuantity" inputMode="decimal" maxLength={10} />
                <TextField label="Most paid (₹)" name="maxAmount" inputMode="decimal" maxLength={16} />
              </ActionForm>
            </details>
            <details>
              <summary className="w-fit cursor-pointer underline">Change name, days or switch off</summary>
              <ActionForm keep action={actions.updatePackage} hidden={{ id: p.id, version: p.version }} submit="Save" className="mt-2 flex flex-wrap items-end gap-3">
                <PackageFields of={p} />
                <CheckField label="In use" name="isActive" defaultChecked={p.isActive} />
              </ActionForm>
            </details>
          </CardContent>
        </Card>
      ))}
      <Card>
        <CardHeader><CardTitle>New package</CardTitle></CardHeader>
        <CardContent>
          <ActionForm keep="until-saved" action={actions.createPackage} hidden={{ hospitalId: hospital.id }} submit="Add package" className="flex flex-wrap items-end gap-3">
            <TextField label="Code" name="code" required maxLength={20} />
            <PackageFields />
          </ActionForm>
        </CardContent>
      </Card>
    </>
  );
}
