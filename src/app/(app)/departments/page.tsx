import type { Metadata } from "next";
import Link from "next/link";

import { FilterBar, matches, readFilter } from "@/components/shared/filter-bar";
import { AccessDenied } from "@/components/shared/access-denied";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { AddDepartment, DepartmentList } from "@/modules/organization/components/departments";
import { DEPARTMENT_TYPES, listBranches, listDepartments } from "@/modules/organization/service";

export const metadata: Metadata = { title: "Departments" };

/** Department Master, for administrators. */
export default async function DepartmentsPage({ searchParams }: PageProps<"/departments">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "organisation", "create")) {
    return <AccessDenied title="Departments" needs="Departments are set up by administrators." />;
  }

  const params = await searchParams;
  const filter = readFilter(params);
  const branches = await listBranches(actor);
  const selected = branches.find((b) => b.id === params.branch) ?? branches[0];
  const all = selected ? await listDepartments(actor, selected.id) : [];
  const departments = all.filter((d) => matches(filter, d.isActive, d.name, d.code));

  return (
    <>
      <PageHeader title="Departments" description="Add, rename and switch off departments. Where each request goes is under Administration, Department routes." />
      {selected ? (
        <>
          <nav aria-label="Branches" className="flex flex-wrap gap-3 text-sm">
            {branches.map((b) => (
              <Link key={b.id} href={`/departments?branch=${b.id}`} aria-current={b.id === selected.id ? "true" : undefined} className={b.id === selected.id ? "font-semibold" : "underline"}>
                {b.hospital.name}: {b.name}
              </Link>
            ))}
          </nav>
          <FilterBar key={selected.id} filter={filter} label="Name or code" hidden={{ branch: selected.id }} />
          <Card>
            <CardHeader>
              <CardTitle>Departments of {selected.name} ({departments.length})</CardTitle>
              <CardDescription>
                <Link className="underline" href={`/administration/organisation/branches/${selected.id}`}>Open the {selected.name} branch page</Link>
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <AddDepartment branchId={selected.id} types={DEPARTMENT_TYPES} />
              <DepartmentList departments={departments} />
            </CardContent>
          </Card>
        </>
      ) : (
        <p className="text-sm">No branch yet. <Link className="underline" href="/administration/organisation">Add one in Organisation.</Link></p>
      )}
    </>
  );
}
