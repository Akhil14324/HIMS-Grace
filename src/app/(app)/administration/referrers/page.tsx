import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { Back, CheckField, ChooseForm, HospitalField, param } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { hospitalsWith, permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/pricing/actions";
import { listReferrers } from "@/modules/pricing/payers";

export const metadata: Metadata = { title: "Referring doctors and hospitals" };

type Referrer = Awaited<ReturnType<typeof listReferrers>>[number];

const Fields = ({ of }: { of?: Referrer }) => (
  <>
    <TextField label="Name" name="name" required maxLength={120} defaultValue={of?.name} className="w-64 max-w-full" />
    <SelectField label="Kind" name="kind" defaultValue={of?.kind ?? "DOCTOR"}><option value="DOCTOR">Doctor</option><option value="HOSPITAL">Hospital</option></SelectField>
    <TextField label="Phone" name="phone" maxLength={20} defaultValue={of?.phone ?? ""} />
    <TextField label="Address" name="address" maxLength={200} defaultValue={of?.address ?? ""} className="w-64 max-w-full" />
  </>
);

export default async function ReferrersPage({ searchParams }: PageProps<"/administration/referrers">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "organisation", "create")) return <AccessDenied title="Referring doctors and hospitals" needs="This list is changed by a Hospital Admin or a Super Admin." />;
  const raw = await searchParams;
  const hospitals = await hospitalsWith(actor, "organisation", "update");
  const hospital = hospitals.find((h) => h.id === param(raw, "hospital")) ?? hospitals[0];
  if (!hospital) return <AccessDenied title="Referring doctors and hospitals" needs="No hospital you administer is switched on." />;
  const q = param(raw, "q");
  const rows = await listReferrers(actor, hospital.id, q);
  return (
    <>
      <PageHeader title="Referring doctors and hospitals" description="Chosen at the counter when a patient was sent by someone."><Back /></PageHeader>
      <ChooseForm submit="Find">
        <HospitalField hospitals={hospitals} value={hospital.id} />
        <TextField label="Name" name="q" defaultValue={q} key={q} />
      </ChooseForm>
      <Card>
        <CardHeader><CardTitle>{hospital.name}</CardTitle><CardDescription>Up to 50 are shown. Search for the others.</CardDescription></CardHeader>
        <CardContent className="flex flex-col gap-3">
          <ActionForm keep="until-saved" action={actions.createReferrer} hidden={{ hospitalId: hospital.id }} submit="Add" className="flex flex-wrap items-end gap-3"><Fields /></ActionForm>
          <ul className="divide-y text-sm" aria-label="Referrers">
            {rows.map((r) => (
              <li key={r.id} className="py-2">
                <details>
                  <summary className="cursor-pointer">{r.name} · {r.kind === "HOSPITAL" ? "hospital" : "doctor"}{r.phone && ` · ${r.phone}`}{!r.isActive && " · switched off"}</summary>
                  <ActionForm keep action={actions.updateReferrer} hidden={{ id: r.id, version: r.version }} submit="Save" variant="outline" className="mt-2 flex flex-wrap items-end gap-3">
                    <Fields of={r} /><CheckField label="In use" name="isActive" defaultChecked={r.isActive} />
                  </ActionForm>
                </details>
              </li>
            ))}
            {!rows.length && <li className="py-2 text-muted-foreground">Nobody here yet, or nothing matches.</li>}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
