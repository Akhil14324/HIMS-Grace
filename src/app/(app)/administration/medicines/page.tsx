import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { Back, CheckField, ChooseForm, Pager, param, withParams } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/catalogue/actions";
import { browseInteractions, INTERACTION_LEVELS, restrictedMedicines } from "@/modules/catalogue/medicines";

export const metadata: Metadata = { title: "Medicine safety" };

const LevelField = ({ value }: { value?: string }) => <SelectField label="How serious" name="level" defaultValue={value ?? "MAJOR"}>{Object.entries(INTERACTION_LEVELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectField>;

export default async function MedicinesPage({ searchParams }: PageProps<"/administration/medicines">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "catalogue", "create")) return <AccessDenied title="Medicine safety" needs="These lists are changed by a Super Admin or a Hospital Admin." />;
  const raw = await searchParams;
  const q = param(raw, "q");
  const [found, { items, doctors }] = await Promise.all([browseInteractions(actor, q, Number(param(raw, "page"))), restrictedMedicines(actor)]);
  const edit = permits(actor, "catalogue", "update", {});
  return (
    <>
      <PageHeader title="Medicine safety" description="A senior doctor must check these lists before real use."><Back /></PageHeader>
      <Card>
        <CardHeader><CardTitle>Medicines that clash ({found.total})</CardTitle><CardDescription>By generic name. The doctor is warned when prescribing.{!edit && " Shared by every hospital, so only a Super Admin changes it."}</CardDescription></CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <ChooseForm submit="Find"><TextField label="Generic name" name="q" defaultValue={q} key={q} /></ChooseForm>
          <ul className="divide-y" aria-label="Medicines that clash">
            {found.rows.map((r) => (
              <li key={r.id} className="py-2">
                <span className="font-medium">{r.genericA} + {r.genericB}</span> <Badge variant="outline">{INTERACTION_LEVELS[r.level]}</Badge>{!r.isActive && <Badge variant="outline">Switched off</Badge>}
                <p className="text-muted-foreground">{r.note}</p>
                {edit && (
                  <details><summary className="w-fit cursor-pointer underline">Change</summary>
                    <ActionForm keep action={actions.updateInteraction} hidden={{ id: r.id, version: r.version }} submit="Save" variant="outline" className="mt-2 flex flex-wrap items-end gap-3">
                      <LevelField value={r.level} /><TextField label="What happens" name="note" required maxLength={300} defaultValue={r.note} className="w-96 max-w-full" /><CheckField label="In use" name="isActive" defaultChecked={r.isActive} />
                    </ActionForm>
                  </details>
                )}
              </li>
            ))}
            {!found.rows.length && <li className="py-2 text-muted-foreground">Nothing matches.</li>}
          </ul>
          <Pager page={found.page} pages={found.pages} total={found.total} noun="pairs" href={(page) => withParams("/administration/medicines", { q }, { page })} />
          {edit && (
            <ActionForm keep="until-saved" action={actions.addInteraction} submit="Add pair" className="flex flex-wrap items-end gap-3">
              <TextField label="First generic name" name="a" required maxLength={120} /><TextField label="Second generic name" name="b" required maxLength={120} /><LevelField /><TextField label="What happens" name="note" required maxLength={300} className="w-72 max-w-full" />
            </ActionForm>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Restricted medicines ({items.length})</CardTitle><CardDescription>Only the doctors named here may prescribe them. A medicine is marked restricted on its item.</CardDescription></CardHeader>
        <CardContent>
          <ul className="divide-y text-sm" aria-label="Restricted medicines">
            {items.map((i) => (
              <li key={i.id} className="flex flex-col gap-2 py-3">
                <span className="font-medium">{i.name}</span>
                {i.restrictedPrescribers.map((p) => (
                  <span key={p.id} className="flex flex-wrap items-center gap-2">{p.user.name} ({p.user.employeeId})<ActionForm action={actions.setPrescriber} hidden={{ itemId: i.id, userId: p.user.id, allowed: "false" }} submit="Remove" variant="outline" /></span>
                ))}
                {!i.restrictedPrescribers.length && <span className="text-muted-foreground">Nobody may prescribe it yet.</span>}
                <ActionForm action={actions.setPrescriber} hidden={{ itemId: i.id, allowed: "true" }} submit="Allow" variant="outline">
                  <SelectField label={`Allow a doctor to prescribe ${i.name}`} name="userId" defaultValue=""><option value="">Choose</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.employeeId})</option>)}</SelectField>
                </ActionForm>
              </li>
            ))}
            {!items.length && <li className="py-2 text-muted-foreground">No medicine is restricted.</li>}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
