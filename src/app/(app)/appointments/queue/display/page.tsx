import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { waitingBoard } from "@/modules/queue/service";

export const metadata: Metadata = { title: "Waiting-room display" };

/** Tokens only, so it may face the waiting room. Reload to refresh. */
export default async function DisplayPage({ searchParams }: PageProps<"/appointments/queue/display">) {
  await requireUser();
  const actor = await requireActor();
  const { departmentId } = await searchParams;
  if (!permits(actor, "visit", "read") || typeof departmentId !== "string" || !/^[0-9a-f-]{36}$/i.test(departmentId)) {
    return <AccessDenied title="Waiting-room display" needs="Choose a department on the queue screen."><Link className="underline" href="/appointments/queue">Open the queue</Link></AccessDenied>;
  }
  const board = await waitingBoard(actor, departmentId);
  const groups = [["Now called", board.called], ["In consultation", board.inService], ["Waiting", board.waiting]] as const;

  return (
    <>
      <PageHeader title={`${board.department}: tokens`} description="Token numbers only. No names or patient details.">
        <Link className="text-sm underline" href={`/appointments/queue?departmentId=${departmentId}`}>Back to the queue</Link>
      </PageHeader>
      <div className="grid gap-4 md:grid-cols-3">
        {groups.map(([title, tokens]) => (
          <Card key={title}>
            <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
            <CardContent>
              <ul aria-label={title} className="flex flex-wrap gap-3 font-mono text-3xl font-semibold">
                {tokens.map((t) => <li key={t}>{t}</li>)}
                {!tokens.length && <li className="text-base font-normal text-muted-foreground">None</li>}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}
