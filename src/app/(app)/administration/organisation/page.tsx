import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/organization/actions";
import { listHospitals } from "@/modules/organization/service";

export const metadata: Metadata = { title: "Organisation" };

const off = (isActive: boolean) => (isActive ? null : <Badge variant="outline">Switched off</Badge>);
const toggle = (isActive: boolean) => (isActive ? "Switch off" : "Switch on");

export default async function OrganisationPage() {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "organisation", "create")) notFound();

  const hospitals = await listHospitals(actor);
  const installation = permits(actor, "organisation", "create", {});

  return (
    <>
      <PageHeader title="Organisation" description="Hospitals and branches. Open a branch for its departments, locations, teams, services and users. Nothing is deleted, only switched off." />
      {hospitals.map((hospital) => (
        <Card key={hospital.id}>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">{hospital.name} ({hospital.code}) {off(hospital.isActive)}</CardTitle>
            {installation && (
              <ActionForm action={actions.setHospitalActive} hidden={{ id: hospital.id, active: String(!hospital.isActive) }} submit={toggle(hospital.isActive)} variant="outline" />
            )}
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <ActionForm key={hospital.name} action={actions.renameHospital} hidden={{ id: hospital.id }} submit="Rename hospital" variant="outline">
              <TextField label={`New name for ${hospital.code}`} name="name" required maxLength={120} defaultValue={hospital.name} />
            </ActionForm>
            <ul className="divide-y" aria-label={`Branches of ${hospital.name}`}>
              {hospital.branches.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span className="flex items-center gap-2">
                    <Link className="underline" href={`/administration/organisation/branches/${b.id}`}>{b.name}</Link> {b.code} {off(b.isActive)}
                  </span>
                  <ActionForm key={b.name} action={actions.renameBranch} hidden={{ id: b.id }} submit="Rename" variant="outline">
                    <TextField label={`New name for ${b.code}`} name="name" required maxLength={120} defaultValue={b.name} />
                  </ActionForm>
                  <ActionForm action={actions.setBranchActive} hidden={{ id: b.id, active: String(!b.isActive) }} submit={toggle(b.isActive)} variant="outline" />
                </li>
              ))}
            </ul>
            <ActionForm action={actions.createBranch} hidden={{ hospitalId: hospital.id }} submit="Add branch">
              <TextField label="Branch code" name="code" required maxLength={20} />
              <TextField label="Branch name" name="name" required maxLength={120} />
            </ActionForm>
          </CardContent>
        </Card>
      ))}
      {installation && (
        <Card>
          <CardHeader><CardTitle>New hospital</CardTitle></CardHeader>
          <CardContent>
            <ActionForm action={actions.createHospital} submit="Add hospital">
              <TextField label="Hospital code" name="code" required maxLength={20} />
              <TextField label="Hospital name" name="name" required maxLength={120} />
            </ActionForm>
          </CardContent>
        </Card>
      )}
    </>
  );
}
