import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { Back, ChooseForm, param } from "@/components/shared/admin";
import { TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { listTests } from "@/modules/catalogue/tests";

export const metadata: Metadata = { title: "Laboratory tests" };

export default async function TestsPage({ searchParams }: PageProps<"/administration/tests">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "catalogue", "create")) return <AccessDenied title="Laboratory tests" needs="Tests are set up by a Super Admin. A Hospital Admin may look at them." />;
  const q = param(await searchParams, "q");
  const tests = await listTests(actor, q);
  return (
    <>
      <PageHeader title="Laboratory tests" description="The sample, the lines on the report and their normal ranges."><Back /></PageHeader>
      <ChooseForm submit="Find"><TextField label="Name or code" name="q" defaultValue={q} key={q} /></ChooseForm>
      <Card>
        <CardHeader><CardTitle>Tests ({tests.length})</CardTitle><CardDescription>To add a test, add its service in the module Laboratory <Link className="underline" href="/administration/services">under Services</Link>.</CardDescription></CardHeader>
        <CardContent>
          <ul className="divide-y text-sm" aria-label="Tests">
            {tests.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link className="underline" href={`/administration/tests/${t.id}`}>{t.name}</Link>
                <span className="flex items-center gap-2 text-muted-foreground">
                  {t.code} · {t.labTestSetup?.sampleType ?? "no sample"} · {t._count.testParameters} lines
                  {(!t.labTestSetup || !t._count.testParameters) && <Badge variant="outline">Not ready</Badge>}{!t.isActive && <Badge variant="outline">Switched off</Badge>}
                </span>
              </li>
            ))}
            {!tests.length && <li className="py-2 text-muted-foreground">No laboratory test matches.</li>}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
