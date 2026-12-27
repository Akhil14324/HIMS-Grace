import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { Back, CheckField, ChooseForm, HospitalField, param } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { hospitalsWith, permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/pricing/actions";
import { listPriceLists } from "@/modules/pricing/admin";
import { listPayers, PAYER_TYPES } from "@/modules/pricing/payers";
import { bedTypeNames } from "@/modules/organization/beds";

export const metadata: Metadata = { title: "Payers" };

type Payer = Awaited<ReturnType<typeof listPayers>>[number];

function PayerFields({ payer, lists, bedTypes }: { payer?: Payer; lists: { id: string; name: string }[]; bedTypes: { id: string; name: string }[] }) {
  return (
    <>
      <TextField label="Name" name="name" required maxLength={120} defaultValue={payer?.name} className="w-72 max-w-full" />
      <SelectField label="Kind" name="type" defaultValue={payer?.type ?? "INSURANCE"}>{Object.entries(PAYER_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectField>
      <SelectField label="Price list" name="priceListId" defaultValue={payer?.priceListId ?? ""}>
        <option value="">Standard prices</option>
        {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </SelectField>
      <SelectField label="Bed type allowed" name="bedTypeId" defaultValue={payer?.bedTypeId ?? ""}>
        <option value="">Any</option>
        {bedTypes.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </SelectField>
      <TextField label="Agreed discount %" name="discount" inputMode="decimal" maxLength={6} defaultValue={payer?.discountPercent.toString() ?? "0"} className="w-32" />
      <TextField label="Payer pays % of the rest" name="share" inputMode="decimal" maxLength={6} defaultValue={payer?.payerSharePercent.toString() ?? "100"} className="w-40" />
      <CheckField label="Out-patients" name="allowsOp" defaultChecked={payer?.allowsOp ?? true} />
      <CheckField label="In-patients" name="allowsIp" defaultChecked={payer?.allowsIp ?? true} />
      <CheckField label="Pharmacy" name="allowsPharmacy" defaultChecked={payer?.allowsPharmacy ?? true} />
      <CheckField label="Letter needed" name="letterRequired" defaultChecked={payer?.letterRequired ?? false} />
    </>
  );
}

export default async function PayersPage({ searchParams }: PageProps<"/administration/payers">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "price", "update")) return <AccessDenied title="Payers" needs="Payers are changed by a Billing Head, a Hospital Admin or a Super Admin." />;
  const raw = await searchParams;
  const hospitals = await hospitalsWith(actor, "price", "update");
  const hospital = hospitals.find((h) => h.id === param(raw, "hospital")) ?? hospitals[0];
  if (!hospital) return <AccessDenied title="Payers" needs="No hospital you administer is switched on." />;
  const [payers, allLists, bedTypes] = await Promise.all([listPayers(actor, hospital.id), listPriceLists(actor, hospital.id), bedTypeNames(hospital.id)]);
  const lists = allLists.filter((l) => l.isActive && !l.isStandard);
  return (
    <>
      <PageHeader title="Payers" description="Insurers, companies and schemes. A change applies to new charges only."><Back /></PageHeader>
      {hospitals.length > 1 && <ChooseForm><HospitalField hospitals={hospitals} value={hospital.id} /></ChooseForm>}
      <Card>
        <CardHeader><CardTitle>{hospital.name}</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3">
          <ul className="divide-y text-sm" aria-label="Payers">
            {payers.map((p) => (
              <li key={p.id} className="py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{p.name}</span> <span className="font-mono text-xs">{p.code}</span>
                  <Badge variant="outline">{PAYER_TYPES[p.type]}</Badge>
                  {!p.isActive && <Badge variant="outline">Switched off</Badge>}
                </div>
                <p className="text-muted-foreground">
                  {p.priceList?.name ?? "Standard prices"} · discount {p.discountPercent.toString()}% · pays {p.payerSharePercent.toString()}%{p.bedType && ` · up to ${p.bedType.name}`}{p.letterRequired && " · letter needed"}
                </p>
                <details>
                  <summary className="w-fit cursor-pointer underline">Change</summary>
                  <ActionForm keep action={actions.updatePayer} hidden={{ id: p.id, version: p.version }} submit="Save" className="mt-2 flex flex-wrap items-end gap-3">
                    <PayerFields payer={p} lists={lists} bedTypes={bedTypes} />
                    <CheckField label="In use" name="isActive" defaultChecked={p.isActive} />
                  </ActionForm>
                </details>
              </li>
            ))}
            {!payers.length && <li className="py-2 text-muted-foreground">No payer yet. Without one, patients pay everything themselves.</li>}
          </ul>
          <details open={!payers.length}>
            <summary className="w-fit cursor-pointer text-sm underline">Add a payer</summary>
            <ActionForm keep="until-saved" action={actions.createPayer} hidden={{ hospitalId: hospital.id }} submit="Add payer" className="mt-3 flex flex-wrap items-end gap-3">
              <TextField label="Code" name="code" required maxLength={20} />
              <PayerFields lists={lists} bedTypes={bedTypes} />
            </ActionForm>
          </details>
        </CardContent>
      </Card>
    </>
  );
}
