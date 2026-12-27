import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/shared/action-form";
import { Back, CheckField, Pager, param, withParams } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { FilterBar, readFilter } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import * as actions from "@/modules/catalogue/actions";
import { browseServices, listCatalogue } from "@/modules/catalogue/service";
import { requireUser } from "@/modules/identity/service";
import { HEADINGS } from "@/modules/pricing/payers";
import { words } from "@/modules/settings/catalogue";

export const metadata: Metadata = { title: "Services" };

export default async function ServicesPage({ searchParams }: PageProps<"/administration/services">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "catalogue", "create")) notFound();
  const raw = await searchParams;
  const filter = readFilter(raw);
  const [{ modules }, found] = await Promise.all([listCatalogue(actor), browseServices(actor, { ...filter, page: Number(param(raw, "page")) })]);
  const installation = permits(actor, "catalogue", "create", {});

  return (
    <>
      <PageHeader title="Services" description="Shared by every hospital. Departments choose which they perform."><Back /></PageHeader>
      {installation && (
        <Card>
          <CardHeader><CardTitle>New service</CardTitle></CardHeader>
          <CardContent>
            <ActionForm action={actions.createService} submit="Add service" keep="until-saved">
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
          <CardTitle>Services ({found.total})</CardTitle>
          {!installation && <CardDescription>Only the Super Admin changes this list.</CardDescription>}
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            {found.rows.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>
                  {s.name} ({s.code}) · {s.module.name}{s.isActive ? "" : " · switched off"}
                  <span className="block text-muted-foreground">
                    {s.serviceDepartments.map((d) => `${d.department.branch.name}: ${d.department.name}`).join("; ") || "No department performs this"}
                  </span>
                  <span className="block text-muted-foreground">
                    {words(s.billHeading)} · tax {s.taxPercent.toString()}%{s.priceEditable && " · price may change at the counter"}{s.defaultTurnaroundMinutes ? ` · ${s.defaultTurnaroundMinutes} minutes allowed` : ""}
                  </span>
                </span>
                {installation && (
                  <details className="basis-full">
                    <summary className="w-fit cursor-pointer underline">Change</summary>
                    <div className="mt-2 flex flex-col gap-3">
                      <ActionForm keep action={actions.renameService} hidden={{ id: s.id }} submit="Rename" variant="outline">
                        <TextField label={`New name for ${s.code}`} name="name" required maxLength={120} defaultValue={s.name} />
                      </ActionForm>
                      <ActionForm keep action={actions.updateServiceBilling} hidden={{ id: s.id }} submit="Save billing" variant="outline" className="flex flex-wrap items-end gap-3">
                        <SelectField label="Bill heading" name="billHeading" defaultValue={s.billHeading}>{HEADINGS.map((h) => <option key={h} value={h}>{words(h)}</option>)}</SelectField>
                        <TextField label="Tax %" name="taxPercent" inputMode="decimal" maxLength={6} defaultValue={s.taxPercent.toString()} className="w-24" />
                        <TextField label="Minutes allowed" name="minutes" type="number" min={1} defaultValue={s.defaultTurnaroundMinutes ?? ""} className="w-32" />
                        <CheckField label="Price may change at the counter" name="priceEditable" defaultChecked={s.priceEditable} />
                        <CheckField label="Quantity may change" name="quantityEditable" defaultChecked={s.quantityEditable} />
                      </ActionForm>
                      <ActionForm action={actions.setServiceActive} hidden={{ id: s.id, active: String(!s.isActive) }} submit={s.isActive ? "Switch off" : "Switch on"} variant="outline" />
                    </div>
                  </details>
                )}
              </li>
            ))}
            {!found.rows.length && <li className="py-2 text-sm text-muted-foreground">Nothing matches.</li>}
          </ul>
          <Pager page={found.page} pages={found.pages} total={found.total} noun="services" href={(page) => withParams("/administration/services", { ...filter }, { page })} />
        </CardContent>
      </Card>
    </>
  );
}
