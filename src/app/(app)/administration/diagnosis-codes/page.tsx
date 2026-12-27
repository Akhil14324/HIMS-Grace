import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { Back, CheckField, ChooseForm, Pager, param, withParams } from "@/components/shared/admin";
import { TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/catalogue/actions";
import { browseCodes } from "@/modules/catalogue/medicines";

export const metadata: Metadata = { title: "Diagnosis codes" };

export default async function CodesPage({ searchParams }: PageProps<"/administration/diagnosis-codes">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "catalogue", "create")) return <AccessDenied title="Diagnosis codes" needs="Codes are changed by a Super Admin. A Hospital Admin may look at them." />;
  const raw = await searchParams;
  const q = param(raw, "q");
  const found = await browseCodes(actor, q, Number(param(raw, "page")));
  const edit = permits(actor, "catalogue", "update", {});
  return (
    <>
      <PageHeader title="Diagnosis codes" description="Suggested to doctors as they type a diagnosis. Choosing one is optional."><Back /></PageHeader>
      <ChooseForm submit="Find"><TextField label="Code or words" name="q" defaultValue={q} key={q} /></ChooseForm>
      <Card>
        <CardHeader><CardTitle>Codes</CardTitle>{!edit && <CardDescription>Shared by every hospital, so only a Super Admin changes them.</CardDescription>}</CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          {edit && <ActionForm keep="until-saved" action={actions.addCode} submit="Add code"><TextField label="Code" name="code" required maxLength={15} className="w-28" /><TextField label="Description" name="description" required maxLength={200} className="w-96 max-w-full" /></ActionForm>}
          <ul className="divide-y" aria-label="Diagnosis codes">
            {found.rows.map((c) => (
              <li key={c.id} className="py-1">
                {edit ? (
                  <details><summary className="cursor-pointer"><span className="font-mono">{c.code}</span> · {c.description}{!c.isActive && " · switched off"}</summary>
                    <ActionForm keep action={actions.updateCode} hidden={{ id: c.id }} submit="Save" variant="outline" className="my-2 flex flex-wrap items-end gap-3"><TextField label="Description" name="description" required maxLength={200} defaultValue={c.description} className="w-96 max-w-full" /><CheckField label="In use" name="isActive" defaultChecked={c.isActive} /></ActionForm>
                  </details>
                ) : <><span className="font-mono">{c.code}</span> · {c.description}{!c.isActive && " · switched off"}</>}
              </li>
            ))}
            {!found.rows.length && <li className="py-1 text-muted-foreground">Nothing matches.</li>}
          </ul>
          <Pager page={found.page} pages={found.pages} total={found.total} noun="codes" href={(page) => withParams("/administration/diagnosis-codes", { q }, { page })} />
        </CardContent>
      </Card>
    </>
  );
}
