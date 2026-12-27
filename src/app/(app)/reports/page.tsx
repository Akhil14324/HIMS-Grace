import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { requireUser } from "@/modules/identity/service";
import { myReports } from "@/modules/reports/service";

export const metadata: Metadata = { title: "Reports" };

export default async function ReportsPage() {
  await requireUser();
  const reports = await myReports(await requireActor());
  if (!reports.length) {
    return <AccessDenied title="Reports" needs="Reports are for the Hospital Admin, billing, department managers, the pharmacy, stores, pathologists and radiologists. Each sees their own." />;
  }
  return (
    <>
      <PageHeader title="Reports" description="Worked out from the saved records when you press Show. Fictional data only." />
      <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        {[...Map.groupBy(reports, (r) => r.group)].map(([group, items]) => (
          <Card key={group}>
            <CardHeader><CardTitle><h2>{group}</h2></CardTitle></CardHeader>
            <CardContent>
              <ul className="flex flex-col gap-3">
                {items.map((r) => (
                  <li key={r.key}>
                    <Link className="font-medium underline underline-offset-4" href={`/reports/${r.key}`}>{r.title}</Link>
                    <p className="text-xs text-muted-foreground">{r.about}</p>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}
