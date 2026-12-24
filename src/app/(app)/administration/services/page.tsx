import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { FilterBar, matches, readFilter } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import * as actions from "@/modules/catalogue/actions";
import { listCatalogue, listMappings } from "@/modules/catalogue/service";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Services" };

export default async function ServicesPage({ searchParams }: PageProps<"/administration/services">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "catalogue", "create")) notFound();
  const filter = readFilter(await searchParams);
  const { modules } = await listCatalogue(actor);
  const services = (await listMappings(actor)).services.filter((s) => matches(filter, s.isActive, s.name, s.code, s.module.name));
  const installation = permits(actor, "catalogue", "create", {});

  return (
    <>
      <PageHeader title="Services" description="Shared by every hospital. Departments choose which they perform." />
      {installation && (
        <Card>
          <CardHeader><CardTitle>New service</CardTitle></CardHeader>
          <CardContent>
            <ActionForm action={actions.createService} submit="Add service">
              <TextField label="Code" name="code" required maxLength={20} />
              <TextField label="Name" name="name" required maxLength={120} />
              <TextField label="Category" name="category" required maxLength={20} />
              <SelectField label="Module" name="moduleId">
                {modules.filter((m) => m.isActive).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </SelectField>
            </ActionForm>
          </CardContent>
        </Card>
      )}
      <FilterBar filter={filter} label="Name, code or module" />
      <Card>
        <CardHeader>
          <CardTitle>Services ({services.length})</CardTitle>
          {!installation && <CardDescription>Only the Super Admin changes this list.</CardDescription>}
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            {services.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>
                  {s.name} ({s.code}) · {s.module.name}{s.isActive ? "" : " · switched off"}
                  <span className="block text-muted-foreground">
                    {s.serviceDepartments.map((d) => `${d.department.branch.name}: ${d.department.name}`).join("; ") || "No department performs this"}
                  </span>
                </span>
                {installation && (
                  <span className="flex flex-wrap items-end gap-2">
                    <ActionForm action={actions.renameService} hidden={{ id: s.id }} submit="Rename" variant="outline">
                      <TextField label={`New name for ${s.code}`} name="name" required maxLength={120} defaultValue={s.name} />
                    </ActionForm>
                    <ActionForm action={actions.setServiceActive} hidden={{ id: s.id, active: String(!s.isActive) }} submit={s.isActive ? "Switch off" : "Switch on"} variant="outline" />
                  </span>
                )}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
