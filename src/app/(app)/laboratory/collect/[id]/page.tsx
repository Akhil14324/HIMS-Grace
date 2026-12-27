import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/laboratory/actions";
import { toCollect } from "@/modules/laboratory/service";
import { Due, PriorityBadge } from "@/modules/results/components/badges";
import { orRefused } from "@/modules/results/refused";

export const metadata: Metadata = { title: "Collect samples" };

export default async function CollectPage({ params }: PageProps<"/laboratory/collect/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  const work = await orRefused(toCollect(actor, id));
  if (!work) {
    return <AccessDenied title="Collect samples" needs="This order does not exist, or it is not for your laboratory or department."><Link className="underline" href="/laboratory">Back to the laboratory</Link></AccessDenied>;
  }
  const ready = work.waiting.filter((w) => !w.paymentDue && !w.blocked);
  return (
    <>
      <PageHeader title="Collect samples" description={work.patient ? `${work.patient.name} · ${work.patient.uhid}` : "Patient not open to your role"}>
        <Link className="text-sm underline" href="/laboratory">Laboratory</Link>
      </PageHeader>
      <Card>
        <CardHeader>
          <CardTitle>Tests waiting for a sample</CardTitle>
          <CardDescription>Ask the patient for their name and date of birth before you take the sample.</CardDescription>
        </CardHeader>
        <CardContent className="text-sm">
          {work.waiting.length ? (
            <ActionForm key={work.waiting.map((w) => w.requestId).join()} action={actions.collect} submit={ready.length ? "Collect and make labels" : "Nothing can be collected yet"} className="flex flex-col items-start gap-3">
              <ul className="w-full divide-y" aria-label="Tests to collect">
                {work.waiting.map((w) => {
                  const held = w.paymentDue || w.blocked;
                  return (
                    <li key={w.requestId} className="py-2">
                      <label className="flex items-start gap-3">
                        <input type="checkbox" name="requestId" value={w.requestId} defaultChecked={!held} disabled={held} className="mt-1" />
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-2 font-medium">{w.test} <PriorityBadge priority={w.priority} /> {w.paymentDue && <Due />}</span>
                          <span className="block">{[w.setup.sampleType, w.setup.container, w.setup.volume].filter(Boolean).join(" · ")}{w.setup.outsideLab ? ` · sent to ${w.setup.outsideLab}` : ""}</span>
                          {w.setup.instructions && <span className="block">{w.setup.instructions}</span>}
                          {w.rejected && <span className="block font-medium">New sample: {w.rejected.number} was rejected ({w.rejected.rejectReason}).</span>}
                          {w.paymentDue && <span className="block">The patient pays at the billing counter first. This page then allows it.</span>}
                          {w.blocked && <span className="block">Waiting for another department.</span>}
                          <span className="block text-muted-foreground">{w.from} · {dateTimeIn(w.orderedAt, work.timezone)}</span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </ActionForm>
          ) : <p className="text-muted-foreground">No test of this patient waits for a sample.</p>}
        </CardContent>
      </Card>
      {!!work.taken.length && (
        <Card>
          <CardHeader><CardTitle>Collected, on the way to the laboratory</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <ul className="divide-y" aria-label="Samples collected">
              {work.taken.map((s) => (
                <li key={s.id} className="flex flex-wrap gap-3 py-1">
                  <span className="font-mono">{s.number}</span><span>{dateTimeIn(s.createdAt, work.timezone)}</span>
                  <Link className="underline" prefetch={false} href={`/print/samples?order=${id}&id=${s.id}`}>Print label</Link>
                </li>
              ))}
            </ul>
            {work.taken.length > 1 && <Link className="underline" prefetch={false} href={`/print/samples?order=${id}&${work.taken.map((s) => `id=${s.id}`).join("&")}`}>Print all {work.taken.length} labels</Link>}
          </CardContent>
        </Card>
      )}
    </>
  );
}
