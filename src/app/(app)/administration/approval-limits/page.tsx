import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { Back, ChooseForm, HospitalField, param } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { hospitalsWith, permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/pricing/actions";
import { APPROVAL_KINDS, listLimits } from "@/modules/pricing/payers";

export const metadata: Metadata = { title: "Approval limits" };

export default async function LimitsPage({ searchParams }: PageProps<"/administration/approval-limits">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "setting", "update")) return <AccessDenied title="Approval limits" needs="Limits are changed by a Hospital Admin or a Super Admin." />;
  const raw = await searchParams;
  const hospitals = await hospitalsWith(actor, "setting", "update");
  const hospital = hospitals.find((h) => h.id === param(raw, "hospital")) ?? hospitals[0];
  if (!hospital) return <AccessDenied title="Approval limits" needs="No hospital you administer is switched on." />;
  const roles = await listLimits(actor, hospital.id);
  return (
    <>
      <PageHeader title="Approval limits" description="Nobody approves their own request, whatever the limit."><Back /></PageHeader>
      {hospitals.length > 1 && <ChooseForm><HospitalField hospitals={hospitals} value={hospital.id} /></ChooseForm>}
      {roles.map((role) => (
        <Card key={role.code}>
          <CardHeader><CardTitle>{role.name}</CardTitle><CardDescription>{hospital.name}</CardDescription></CardHeader>
          <CardContent>
            <ul className="divide-y text-sm" aria-label={`Limits of ${role.name}`}>
              {role.limits.map((l) => (
                <li key={l.kind} className="py-3">
                  <ActionForm keep action={actions.saveLimit} hidden={{ hospitalId: hospital.id, roleCode: role.code, kind: l.kind }} submit="Save" variant="outline" className="flex flex-wrap items-end gap-3">
                    <span className="w-60 pb-2 font-medium">{APPROVAL_KINDS[l.kind]}</span>
                    <SelectField label="May approve" name="mode" defaultValue={l.mode} key={l.mode}>
                      <option value="none">Nothing</option>
                      <option value="limit">Up to the limit</option>
                      <option value="any">Any amount</option>
                    </SelectField>
                    <TextField label="Highest amount (₹)" name="maxAmount" inputMode="decimal" maxLength={16} defaultValue={l.maxAmount?.toString() ?? ""} className="w-36" />
                    {l.kind === "CONCESSION" && <TextField label="Highest %" name="maxPercent" inputMode="decimal" maxLength={6} defaultValue={l.maxPercent?.toString() ?? ""} className="w-28" />}
                  </ActionForm>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ))}
      {!roles.length && <p className="text-sm">No role may approve anything. A Super Admin sets that under Role permissions.</p>}
    </>
  );
}
