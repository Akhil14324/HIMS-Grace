import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { FilterBar, matches, readFilter } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { listBranchServices } from "@/modules/catalogue/service";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/organization/actions";
import { AddDepartment, DepartmentList } from "@/modules/organization/components/departments";
import { DEPARTMENT_TYPES, getBranch, LOCATION_TYPES } from "@/modules/organization/service";
import { listBranchUsers } from "@/modules/users/service";

export const metadata: Metadata = { title: "Branch" };

export default async function BranchPage({ params, searchParams }: PageProps<"/administration/organisation/branches/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  if (!permits(actor, "organisation", "create") || !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const branch = await getBranch(actor, id);
  if (!branch) notFound();

  const filter = readFilter(await searchParams);
  const departments = branch.departments.filter((d) => matches(filter, d.isActive, d.name, d.code));
  const locations = branch.locations.filter((l) => matches(filter, l.isActive, l.name, l.code));
  const teams = branch.departments.flatMap((d) => d.teams.map((t) => ({ ...t, department: d })));
  const services = await listBranchServices(actor, id);
  const users = permits(actor, "user", "read") ? await listBranchUsers(actor, id) : null;
  const on = branch.departments.filter((d) => d.isActive).length;

  return (
    <>
      <PageHeader
        title={branch.name}
        description={`${branch.hospital.name} · ${branch.code} · ${on} of ${branch.departments.length} departments switched on${branch.isActive ? "" : " · branch switched off"}`}
      >
        <Link className="text-sm underline" href="/administration/organisation">Back to organisation</Link>
      </PageHeader>
      <Card>
        <CardHeader>
          <CardTitle>Printed on papers</CardTitle>
          <CardDescription>The top of every bill, receipt, prescription and report of this branch.</CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm keep action={actions.updateBranchDetails} hidden={{ id }} submit="Save details" variant="outline">
            <TextField label="Address" name="address" maxLength={300} defaultValue={branch.address ?? ""} className="w-96 max-w-full" />
            <TextField label="Phone" name="phone" maxLength={40} defaultValue={branch.phone ?? ""} />
            <TextField label="GST number" name="gstin" maxLength={15} defaultValue={branch.gstin ?? ""} />
          </ActionForm>
        </CardContent>
      </Card>
      <FilterBar filter={filter} label="Find department or location" />

      <Card>
        <CardHeader>
          <CardTitle>Departments ({departments.length})</CardTitle>
          <CardDescription>Switching applies to this branch only. Open a department for its teams, modules and services.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <AddDepartment branchId={id} types={DEPARTMENT_TYPES} />
          <DepartmentList departments={departments} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Locations ({locations.length})</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3">
          <ul className="divide-y" aria-label="Locations">
            {locations.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span className="flex items-center gap-2">
                  {l.name} ({l.type.toLowerCase()}, {l.code}) {!l.isActive && <Badge variant="outline">Switched off</Badge>}
                </span>
                <ActionForm key={l.name} action={actions.renameLocation} hidden={{ id: l.id }} submit="Rename" variant="outline">
                  <TextField label={`New name for ${l.code}`} name="name" required maxLength={120} defaultValue={l.name} />
                </ActionForm>
                <ActionForm action={actions.setLocationActive} hidden={{ id: l.id, active: String(!l.isActive) }} submit={l.isActive ? "Switch off" : "Switch on"} variant="outline" />
              </li>
            ))}
          </ul>
          <ActionForm action={actions.createLocation} hidden={{ branchId: id }} submit="Add location">
            <TextField label="Location code" name="code" required maxLength={20} />
            <TextField label="Location name" name="name" required maxLength={120} />
            <SelectField label="Kind" name="type">
              {LOCATION_TYPES.map((t) => <option key={t} value={t}>{t.toLowerCase()}</option>)}
            </SelectField>
          </ActionForm>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Teams ({teams.length})</CardTitle>
          <CardDescription>Added and changed on the department&apos;s page.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y text-sm" aria-label="Teams">
            {teams.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{t.name} ({t.code}){t.isActive ? "" : " · switched off"}</span>
                <span className="text-muted-foreground">
                  <Link className="underline" href={`/administration/departments/${t.department.id}`}>{t.department.name}</Link> · {t._count.teamMembers} members
                </span>
              </li>
            ))}
            {!teams.length && <li className="py-2 text-muted-foreground">No teams yet.</li>}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Services ({services.length})</CardTitle></CardHeader>
        <CardContent>
          <ul className="divide-y text-sm" aria-label="Services">
            {services.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{s.service.name} ({s.service.code})</span>
                <Link className="underline" href={`/administration/departments/${s.department.id}`}>{s.department.name}</Link>
              </li>
            ))}
            {!services.length && <li className="py-2 text-muted-foreground">No department here performs a service yet.</li>}
          </ul>
        </CardContent>
      </Card>

      {users && (
        <Card>
          <CardHeader>
            <CardTitle>Assigned users ({users.length})</CardTitle>
            <CardDescription>People with a role at this branch or its departments. Hospital-wide roles are not listed.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm" aria-label="Assigned users">
              {users.map((u) => (
                <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <Link className="underline" href={`/administration/users/${u.id}`}>{u.name}</Link>
                  <span className="text-muted-foreground">
                    {u.employeeId} · {u.roles.join("; ")}{u.status === "ACTIVE" ? "" : " · deactivated"}
                  </span>
                </li>
              ))}
              {!users.length && <li className="py-2 text-muted-foreground">Nobody is assigned here yet.</li>}
            </ul>
          </CardContent>
        </Card>
      )}
    </>
  );
}
