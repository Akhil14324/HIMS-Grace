import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { Back } from "@/components/shared/admin";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { ImportForm } from "@/modules/pricing/components/import-form";
import { importChoices, IMPORTS, MAX_ROWS } from "@/modules/pricing/import";

export const metadata: Metadata = { title: "Load from a file" };

export default async function ImportPage() {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "price", "update")) return <AccessDenied title="Load from a file" needs="Files are loaded by a Billing Head, a Hospital Admin or a Super Admin." />;
  const lists = await importChoices(actor);
  const shared = permits(actor, "catalogue", "create", {});
  const kinds = Object.entries(IMPORTS).filter(([, i]) => i.needsList || shared).map(([id, i]) => ({ id, label: i.label, needsList: i.needsList, help: i.help, columns: Object.keys(i.columns).map((c) => ((i.required as readonly string[]).includes(c) ? `${c} (needed)` : c)).join(", ") }));
  return (
    <>
      <PageHeader title="Load from a file" description="Save your Excel sheet as CSV. The file is checked first, then everything is saved, or nothing."><Back /></PageHeader>
      {!shared && <p className="text-sm text-muted-foreground">Services and items are shared by every hospital, so only a Super Admin loads them.</p>}
      <Card>
        <CardHeader><CardTitle>Choose a file</CardTitle><CardDescription>Up to {MAX_ROWS.toLocaleString("en-IN")} rows at a time.</CardDescription></CardHeader>
        <CardContent><ImportForm kinds={kinds} lists={lists} /></CardContent>
      </Card>
    </>
  );
}
