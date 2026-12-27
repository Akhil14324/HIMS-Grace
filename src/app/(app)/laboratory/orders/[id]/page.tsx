import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { dateTimeIn, localParts } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/laboratory/actions";
import { NOT_DONE } from "@/modules/laboratory/policy";
import { openLabOrder } from "@/modules/laboratory/service";
import { Due, FlagBadge, PriorityBadge, StateBadge } from "@/modules/results/components/badges";
import { LabTable } from "@/modules/results/components/lab-table";
import { Notices } from "@/modules/results/components/notices";
import { Versions } from "@/modules/results/components/versions";
import { orRefused } from "@/modules/results/refused";
import type { LabContent } from "@/modules/results/policy";

export const metadata: Metadata = { title: "Laboratory order" };

type Open = NonNullable<Awaited<ReturnType<typeof openLabOrder>>>;
const box = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm";

function ResultForm({ work, submit, reason }: { work: Open; submit: string; reason: boolean }) {
  const zone = work.order.request.branch.timezone;
  return (
    <ActionForm keep action={actions.saveResults} hidden={{ id: work.order.request.id, version: work.draft?.version ?? 0 }} submit={submit} className="flex flex-col items-start gap-3">
      {reason && <TextField label="Reason for the correction" name="reason" required maxLength={300} defaultValue={work.draft?.reason ?? ""} className="w-72 sm:w-96" />}
      <ul className="w-full divide-y text-sm" aria-label="Lines of the test">
        {work.lines.map((l) => (
          <li key={l.id} className="grid gap-x-4 gap-y-1 py-2 sm:grid-cols-[12rem_10rem_1fr_12rem] sm:items-center">
            <div className="font-medium">{l.name}<span className="block text-xs font-normal text-muted-foreground">{l.range && `Normal ${l.range}`} {l.unit}</span></div>
            {l.kind === "CHOICE" ? (
              <select name={`value:${l.id}`} aria-label={l.name} defaultValue={l.now?.value ?? ""} className={box}>
                <option value="">Choose…</option>
                {[...l.choices, NOT_DONE].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            ) : <input name={`value:${l.id}`} aria-label={l.name} defaultValue={l.now?.value ?? ""} autoComplete="off" maxLength={200} inputMode={l.kind === "NUMBER" ? "decimal" : undefined} className={box} />}
            <div className="flex flex-wrap items-center gap-x-3">
              <FlagBadge flag={l.now?.flag ?? null} />
              {l.now?.second && <span>{l.now.second}</span>}
              {!!l.previous.length && <span className="text-xs text-muted-foreground">Before: {l.previous.map((p) => `${p.value} (${localParts(p.at, zone).date})`).join(", ")}</span>}
            </div>
            <input name={`note:${l.id}`} aria-label={`Note on ${l.name}`} placeholder="Note" defaultValue={l.now?.comment ?? ""} autoComplete="off" maxLength={200} className={box} />
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-3">
        <TextField label="Method (optional)" name="method" maxLength={120} defaultValue={work.content?.method ?? ""} />
        <TextField label="Comment on the report (optional)" name="comment" maxLength={1000} defaultValue={work.content?.comment ?? ""} className="w-72 sm:w-96" />
      </div>
      <p className="text-xs text-muted-foreground">For a line that could not be measured, write &quot;{NOT_DONE}&quot;.</p>
    </ActionForm>
  );
}

export default async function LabOrderPage({ params }: PageProps<"/laboratory/orders/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  const work = await orRefused(openLabOrder(actor, id));
  if (!work) {
    return <AccessDenied title="Laboratory order" needs="This order does not exist, was cancelled, or is not for your laboratory."><Link className="underline" href="/laboratory">Back to the laboratory</Link></AccessDenied>;
  }
  const { order, sample, draft, signed } = work;
  const { patient, request } = order;
  const zone = request.branch.timezone;
  const outside = order.service.labTestSetup!.outsideLab;
  const drafted = draft ? work.content : null;
  const told = !!drafted?.criticalAt && request.criticalNotices.some((c) => c.readBack && c.createdAt >= new Date(drafted.criticalAt!));

  return (
    <>
      <PageHeader title={order.service.name} description={`${patient.givenName} ${patient.familyName ?? ""} · ${patient.uhid} · ${patient.sex.toLowerCase()} · ${work.age}`}>
        <Link className="text-sm underline" href="/laboratory">Laboratory</Link>
      </PageHeader>
      <Card>
        <CardContent className="flex flex-col gap-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <StateBadge state={work.state} /><PriorityBadge priority={request.priority} />{work.state === "TO_COLLECT" && work.paymentDue && <Due />}
            {outside && <Badge variant="secondary">Sent to {outside}</Badge>}
          </div>
          <p>Ordered by {(request.orderedBy ?? request.requestedBy).name}, {order.sourceDepartment.name}, {dateTimeIn(request.createdAt, zone)} · {request.number}</p>
          {request.clinicalNote && <p>Reason: {request.clinicalNote}</p>}
          {work.state === "TO_COLLECT" && <div><Button asChild size="sm"><Link href={`/laboratory/collect/${request.id}`}>Collect sample</Link></Button></div>}
          <ul className="divide-y" aria-label="Samples">
            {work.samples.map((s) => (
              <li key={s.id} className="flex flex-col gap-2 py-2">
                <div>
                  <span className="font-mono font-medium">{s.number}</span> · {s.sampleType} · collected {dateTimeIn(s.createdAt, zone)} by {s.collectedBy.name}
                  {s.receivedAt && ` · received ${dateTimeIn(s.receivedAt, zone)}`}{s.replaces && ` · replaces ${s.replaces.number}`}
                  {s.status === "REJECTED" ? <strong> · Rejected: {s.rejectReason}</strong> : <> · <Link className="underline" prefetch={false} href={`/print/samples?order=${request.id}&id=${s.id}`}>Label</Link></>}
                </div>
                {s.status !== "REJECTED" && !signed && (
                  <div className="flex flex-wrap items-end gap-3">
                    {s.status === "COLLECTED" && <ActionForm action={actions.receive} hidden={{ id: s.id, version: s.version }} submit="Receive sample" />}
                    <details>
                      <summary className="cursor-pointer underline">Reject this sample</summary>
                      <ActionForm action={actions.reject} hidden={{ id: s.id, version: s.version }} submit="Reject and ask for a new one" variant="outline" className="mt-2 flex flex-wrap items-end gap-2">
                        <TextField label="Why it is rejected" name="reason" required maxLength={200} />
                      </ActionForm>
                    </details>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      {sample?.status === "RECEIVED" && !signed && (
        <Card>
          <CardHeader><CardTitle>Results</CardTitle><CardDescription>{outside ? `Type the results as ${outside} reported them.` : "Nobody outside the laboratory sees them until they are signed."}</CardDescription></CardHeader>
          <CardContent>
            {work.lines.length ? <ResultForm work={work} submit="Save results" reason={false} /> : <p className="text-sm">This test has no lines yet. An administrator adds them in the laboratory setup.</p>}
          </CardContent>
        </Card>
      )}

      {draft && drafted && (
        <Card>
          <CardHeader>
            <CardTitle>{signed ? "Check the correction and sign" : "Check and sign"}</CardTitle>
            <CardDescription>As saved {dateTimeIn(draft.updatedAt, zone)}. Started by {draft.author.name}.{draft.reason ? ` Reason: ${draft.reason}` : ""}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <LabTable content={drafted} />
            {drafted.comment && <p className="whitespace-pre-wrap text-sm">{drafted.comment}</p>}
            <Notices rows={request.criticalNotices} zone={zone} requestId={request.id} action={actions.tell} open
              needed={drafted.criticalAt && !told ? "Critical value. Tell the doctor or nurse now, and record it here. It cannot be signed before that." : null} />
            {!work.maySign ? <p className="text-sm text-muted-foreground">A Pathologist signs the report.</p>
              : (!drafted.criticalAt || told) && <ActionForm action={actions.sign} hidden={{ id: request.id, version: draft.version }} submit="Sign report" />}
          </CardContent>
        </Card>
      )}

      {signed && (
        <Card>
          <CardHeader>
            <CardTitle>{signed.number > 1 ? "Corrected report" : "Signed report"}</CardTitle>
            <CardDescription>{signed.signedBy?.name}, {dateTimeIn(signed.signedAt!, zone)}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <LabTable content={signed.content as unknown as LabContent} />
            {!draft && <Notices rows={request.criticalNotices} zone={zone} requestId={request.id} action={actions.tell} open={false} needed={null} />}
            <Versions recordId={work.recordId!} versions={work.versions} zone={zone} />
            {work.maySign && (
              <details open={!!draft}>
                <summary className="cursor-pointer underline">Correct this report</summary>
                <div className="mt-3"><ResultForm work={work} submit="Save correction" reason /></div>
              </details>
            )}
          </CardContent>
        </Card>
      )}
    </>
  );
}
