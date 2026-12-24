import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import * as catalogueActions from "@/modules/catalogue/actions";
import { departmentSetup, listCatalogue } from "@/modules/catalogue/service";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/organization/actions";
import { getDepartment } from "@/modules/organization/service";

export const metadata: Metadata = { title: "Department" };

export default async function DepartmentPage({ params }: PageProps<"/administration/departments/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  if (!permits(actor, "organisation", "create") || !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const department = await getDepartment(actor, id);
  if (!department) notFound();
  const setup = await departmentSetup(actor, id);
  const { modules, services } = await listCatalogue(actor);

  return (
    <>
      <PageHeader title={department.name} description={`${department.code} · ${department.type.toLowerCase()} · ${department.branch.name}${department.isActive ? "" : " · switched off"}`}>
        <Link className="text-sm underline" href={`/administration/organisation/branches/${department.branchId}`}>Back to {department.branch.name}</Link>
      </PageHeader>
      <Card>
        <CardHeader><CardTitle>Details</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3">
          <ActionForm key={department.version} action={actions.renameDepartment} hidden={{ id, version: department.version }} submit="Rename">
            <TextField label="Name" name="name" required maxLength={120} defaultValue={department.name} />
          </ActionForm>
          <ActionForm action={actions.setDepartmentActive} hidden={{ id, active: String(!department.isActive) }} submit={department.isActive ? "Switch department off" : "Switch department on"} variant="outline" />
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Teams</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4">
          {department.teams.map((team) => (
            <section key={team.id} aria-label={team.name} className="flex flex-col gap-2 border-b pb-3 text-sm">
              <p className="font-medium">{team.name} ({team.code}){team.isActive ? "" : " · switched off"}</p>
              <div className="flex flex-wrap items-end gap-2">
                <ActionForm key={team.name} action={actions.renameTeam} hidden={{ id: team.id }} submit="Rename team" variant="outline">
                  <TextField label={`New name for team ${team.code}`} name="name" required maxLength={120} defaultValue={team.name} />
                </ActionForm>
                <ActionForm action={actions.setTeamActive} hidden={{ id: team.id, active: String(!team.isActive) }} submit={team.isActive ? "Switch team off" : "Switch team on"} variant="outline" />
              </div>
              {team.teamMembers.map((m) => (
                <div key={m.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>{m.user.name} ({m.user.employeeId})</span>
                  <ActionForm action={actions.endTeamMember} hidden={{ id: m.id }} submit="Remove" variant="outline" />
                </div>
              ))}
              <ActionForm action={actions.addTeamMember} hidden={{ teamId: team.id }} submit="Add member">
                <TextField label="Employee ID" name="employeeId" required maxLength={40} />
              </ActionForm>
            </section>
          ))}
          <ActionForm action={actions.createTeam} hidden={{ departmentId: id }} submit="Add team">
            <TextField label="Team code" name="code" required maxLength={20} />
            <TextField label="Team name" name="name" required maxLength={120} />
          </ActionForm>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Modules switched on</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          {setup.modules.map((m) => (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>{m.module.name}</span>
              <ActionForm action={catalogueActions.setDepartmentModule} hidden={{ departmentId: id, moduleId: m.moduleId, enabled: "false" }} submit="Switch off" variant="outline" />
            </div>
          ))}
          <ActionForm action={catalogueActions.setDepartmentModule} hidden={{ departmentId: id, enabled: "true" }} submit="Switch on module">
            <SelectField label="Module" name="moduleId">
              {modules.filter((m) => m.isActive && !setup.modules.some((s) => s.moduleId === m.id)).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </SelectField>
          </ActionForm>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Services performed here</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          {setup.services.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>{s.service.name} ({s.service.code})</span>
              <ActionForm action={catalogueActions.removeDepartmentService} hidden={{ id: s.id }} submit="Remove" variant="outline" />
            </div>
          ))}
          <ActionForm action={catalogueActions.addDepartmentService} hidden={{ departmentId: id }} submit="Add service">
            <SelectField label="Service" name="serviceId">
              {services.filter((s) => s.isActive && !setup.services.some((x) => x.serviceId === s.id)).map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
            </SelectField>
          </ActionForm>
        </CardContent>
      </Card>
    </>
  );
}
