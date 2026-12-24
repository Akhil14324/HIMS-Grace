import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/shared/action-form";
import { FilterBar, matches, readFilter } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import * as actions from "@/modules/catalogue/actions";
import { listMappings } from "@/modules/catalogue/service";
import { requireUser } from "@/modules/identity/service";
import { moduleRegistry, platformCapabilities } from "@/modules/registry";

export const metadata: Metadata = { title: "Modules" };

export default async function ModulesPage({ searchParams }: PageProps<"/administration/modules">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "catalogue", "create")) notFound();
  const filter = readFilter(await searchParams);
  const installation = permits(actor, "catalogue", "create", {});
  const built = new Map([...moduleRegistry, ...platformCapabilities].map((m) => [m.code, m.status]));
  const modules = (await listMappings(actor)).modules.filter((m) => matches(filter, m.isActive, m.name, m.code));

  return (
    <>
      <PageHeader title="Modules" description="Switching a module on for a department records its use. It does not build screens that are still planned." />
      <FilterBar filter={filter} label="Name or code" />
      {[false, true].map((core) => {
        const rows = modules.filter((m) => m.isCore === core);
        return (
          <Card key={String(core)}>
            <CardHeader>
              <CardTitle>{core ? "Platform capabilities" : "Functional modules"} ({rows.length})</CardTitle>
              {!installation && <CardDescription>Only the Super Admin changes availability.</CardDescription>}
            </CardHeader>
            <CardContent>
              <ul className="divide-y" aria-label={core ? "Platform capabilities" : "Functional modules"}>
                {rows.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span>
                      {m.name} ({m.code}) · {built.get(m.code) ?? "planned"}{m.isActive ? "" : " · switched off"}
                      {m.departmentModules.length > 0 && (
                        <details className="text-muted-foreground">
                          <summary>Used by {m.departmentModules.length} {m.departmentModules.length === 1 ? "department" : "departments"}</summary>
                          {m.departmentModules.map((d) => <p key={d.id}>{d.department.branch.name}: {d.department.name}</p>)}
                        </details>
                      )}
                    </span>
                    {installation && (
                      <ActionForm action={actions.setModuleActive} hidden={{ id: m.id, active: String(!m.isActive) }} submit={m.isActive ? "Switch off" : "Switch on"} variant="outline" />
                    )}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        );
      })}
    </>
  );
}
