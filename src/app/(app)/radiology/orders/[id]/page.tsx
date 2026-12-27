import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { clock, dateTimeIn, localParts } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/radiology/actions";
import { ScanImages } from "@/modules/images/components/scan-images";
import { UploadField } from "@/modules/images/components/upload-field";
import { FormFSection } from "@/modules/radiology/components/form-f";
import { ReportEditor } from "@/modules/radiology/components/report-editor";
import { formFDefaults, formFWords, openScan } from "@/modules/radiology/service";
import { Due, PriorityBadge, StateBadge } from "@/modules/results/components/badges";
import { Notices } from "@/modules/results/components/notices";
import { ReportText } from "@/modules/results/components/report-text";
import { Versions } from "@/modules/results/components/versions";
import type { RadiologyContent } from "@/modules/results/policy";
import { orRefused } from "@/modules/results/refused";

export const metadata: Metadata = { title: "Radiology order" };

export default async function ScanPage({ params }: PageProps<"/radiology/orders/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  const scan = await orRefused(openScan(actor, id));
  if (!scan) {
    return <AccessDenied title="Radiology order" needs="This order does not exist, was cancelled, or is not for your department."><Link className="underline" href="/radiology">Back to radiology</Link></AccessDenied>;
  }
  const { order, study, draft, signed, content, state } = scan;
  const { patient, request } = order;
  const zone = request.branch.timezone;
  const hidden = { id: request.id, version: request.imagingStudy?.version ?? 0 };
  const waiting = state === "TO_BOOK" || state === "BOOKED";
  const formFSigned = !scan.pregnancy || !!scan.formF?.signedAt;
  const soon = localParts(study?.scheduledStart ?? scan.nextSlot, zone);
  const safety = study?.safetyAnswers as { answers: Record<string, string>; remark: string | null; approvedBy?: { name: string } } | null | undefined;
  const yes = Object.entries(safety?.answers ?? {}).filter(([, a]) => a === "yes").map(([q]) => q);
  const told = !!content?.urgentAt && request.criticalNotices.some((c) => c.readBack && c.createdAt >= new Date(content.urgentAt!));

  return (
    <>
      <PageHeader title={order.service.name} description={`${patient.givenName} ${patient.familyName ?? ""} · ${patient.uhid} · ${patient.sex.toLowerCase()} · ${scan.age}`}>
        <Link className="text-sm underline" href="/radiology">Radiology</Link>
      </PageHeader>
      <LiveRefresh topics={["order", "billing"]} branch={order.branchId} />
      <Card>
        <CardContent className="flex flex-col gap-1 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <StateBadge state={state} /><PriorityBadge priority={request.priority} />{waiting && scan.paymentDue && <Due />}
            {!formFSigned && <Badge variant="destructive">Form F not signed</Badge>}
          </div>
          <p>Ordered by {(request.orderedBy ?? request.requestedBy).name}, {order.sourceDepartment.name}, {dateTimeIn(request.createdAt, zone)} · {request.number}</p>
          <p>Reason: {request.clinicalNote ?? "none written"}</p>
          <p>Diagnosis: {scan.diagnoses.map((d) => `${d.description} (${d.kind.toLowerCase()})`).join("; ") || "none recorded"}</p>
          {study && <p>{[study.number, study.room?.name, study.scheduledStart && `booked ${dateTimeIn(study.scheduledStart, zone)}`, study.performedAt && `done ${dateTimeIn(study.performedAt, zone)}`, study.filmsUsed !== null && `${study.filmsUsed} film${study.filmsUsed === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</p>}
          {!!yes.length && <p role="note" className="font-medium">Answered yes: {yes.join(" ")}{safety?.remark ? ` ${safety.remark}` : ""}{safety?.approvedBy && ` Approved by ${safety.approvedBy.name}.`}</p>}
          {!!scan.cautions.length && <ul aria-label="Warnings from earlier" className="font-medium text-destructive">{scan.cautions.map((c, i) => <li key={i}>{dateTimeIn(c.at, zone).split(",")[0]}: {c.text}</li>)}</ul>}
        </CardContent>
      </Card>

      {scan.pregnancy && (waiting || scan.formF) && (
        <Card>
          <CardHeader><CardTitle>Form F</CardTitle><CardDescription>Required by law before an ultrasound in pregnancy. Never record the sex of the foetus anywhere.</CardDescription></CardHeader>
          <CardContent><FormFSection requestId={request.id} form={scan.formF} start={formFDefaults(scan)} maySign={scan.maySign} zone={zone} words={await formFWords(request.branch.hospitalId)} /></CardContent>
        </Card>
      )}

      {waiting && (
        <Card>
          <CardHeader><CardTitle>Do the scan</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-4 text-sm">
            {scan.paymentDue ? <p>The patient pays at the billing counter first. This page then allows it.</p> : !formFSigned ? <p>The radiologist signs Form F first.</p> : (
              <ActionForm keep action={actions.start} hidden={hidden} submit="Start scan" className="flex flex-col items-start gap-3">
                <div className="group flex flex-col items-start gap-3">
                {scan.questions.map((q, i) => (
                  <fieldset key={q} className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <legend className="float-left mr-4 font-medium">{q}</legend>
                    <input type="hidden" name="question" value={q} />
                    {["no", "yes"].map((a) => <label key={a} className="flex items-center gap-1"><input type="radio" name={`answer:${i}`} value={a} required /> {a === "no" ? "No" : "Yes"}</label>)}
                  </fieldset>
                ))}
                <p className="hidden font-medium group-has-[input[value=yes]:checked]:block">A question was answered yes. {scan.needsDoctor ? "Ask a doctor before going on, and write who approved the scan and why." : "Write why the scan may still be done."}</p>
                <TextField label="Remark (needed after a yes)" name="remark" maxLength={300} className="w-72 sm:w-96" />
                <div className="hidden group-has-[input[value=yes]:checked]:block">
                  <SelectField label="Doctor who approved" name="approvedById" defaultValue=""><option value="">{scan.needsDoctor ? "Choose…" : "Nobody asked"}</option>{scan.approvers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</SelectField>
                </div>
                </div>
              </ActionForm>
            )}
            <details open={state === "TO_BOOK"}>
              <summary className="cursor-pointer underline">{state === "BOOKED" ? "Change or cancel the booking" : "Book a room for later"}</summary>
              <div className="mt-3 flex flex-col gap-3">
                {scan.rooms.length ? (
                  <ActionForm keep action={actions.book} hidden={hidden} submit={state === "BOOKED" ? "Change booking" : "Book"} variant="outline" className="flex flex-wrap items-end gap-3">
                    <SelectField label="Room" name="roomId" defaultValue={study?.roomId ?? undefined}>{scan.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</SelectField>
                    <TextField label="Date and time" name="at" type="datetime-local" required defaultValue={`${soon.date}T${clock(soon.minute)}`} className="w-52" />
                    <TextField label="Minutes" name="minutes" type="number" min={5} max={240} required defaultValue={30} className="w-24" />
                  </ActionForm>
                ) : <p>No room is set up for this department. An administrator adds rooms under Organisation.</p>}
                {state === "BOOKED" && <ActionForm action={actions.cancelBooking} hidden={hidden} submit="Cancel booking" variant="outline" />}
              </div>
            </details>
          </CardContent>
        </Card>
      )}

      {state === "UNDER_WAY" && (
        <Card>
          <CardHeader><CardTitle>Finish the scan</CardTitle></CardHeader>
          <CardContent>
            <ActionForm action={actions.finish} hidden={hidden} submit="Scan done"><TextField label="Films used" name="films" type="number" min={0} max={50} required defaultValue={0} className="w-24" /></ActionForm>
          </CardContent>
        </Card>
      )}

      {study?.performedAt && !scan.pregnancy && (
        <Card>
          <CardHeader><CardTitle>Pictures ({scan.images.length})</CardTitle><CardDescription>Saved from the machine as JPEG or PNG. Doctors see them with the signed report.</CardDescription></CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <ScanImages ids={scan.images.map((i) => i.id)} />
            <ActionForm action={actions.addImage} hidden={{ id: request.id }} submit="Add picture" variant="outline"><UploadField label="Picture" hint="JPEG or PNG, up to 2.5 MB" /></ActionForm>
            {!!scan.images.length && (
              <details>
                <summary className="cursor-pointer underline">Remove a picture</summary>
                <ActionForm action={actions.removeImage} hidden={{ id: request.id }} submit="Remove" variant="outline" className="mt-2 flex flex-wrap items-end gap-2">
                  <SelectField label="Picture" name="imageId">{scan.images.map((i, n) => <option key={i.id} value={i.id}>Picture {n + 1}, {dateTimeIn(i.createdAt, zone)}</option>)}</SelectField>
                  <TextField label="Reason" name="reason" required maxLength={300} />
                </ActionForm>
              </details>
            )}
          </CardContent>
        </Card>
      )}

      {(state === "DONE" || draft) && (
        <Card>
          <CardHeader>
            <CardTitle>{signed ? "Correction" : "Report"}</CardTitle>
            <CardDescription>{draft ? `Draft saved ${dateTimeIn(draft.updatedAt, zone)}, started by ${draft.author.name}. ` : ""}Nobody outside radiology sees it until it is signed.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {draft && <Notices rows={request.criticalNotices} zone={zone} requestId={request.id} action={actions.tell} open
              needed={content?.urgentAt && !told ? "Urgent finding. Tell the doctor or nurse now, and record it here. It cannot be signed before that." : null} />}
            {scan.maySign ? <Editor scan={scan} /> : draft && content ? <ReportText content={content} /> : <p className="text-sm text-muted-foreground">A Radiologist writes and signs the report.</p>}
          </CardContent>
        </Card>
      )}

      {signed && (
        <Card>
          <CardHeader><CardTitle>{signed.number > 1 ? "Corrected report" : "Signed report"}</CardTitle><CardDescription>{signed.signedBy?.name}, {dateTimeIn(signed.signedAt!, zone)}</CardDescription></CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <ReportText content={signed.content as unknown as RadiologyContent} />
            {!draft && <Notices rows={request.criticalNotices} zone={zone} requestId={request.id} action={actions.tell} open={false} needed={null} />}
            <Versions recordId={scan.recordId!} versions={scan.versions} zone={zone} />
            {scan.maySign && !draft && <details><summary className="cursor-pointer underline">Correct this report</summary><div className="mt-3"><Editor scan={scan} /></div></details>}
          </CardContent>
        </Card>
      )}

      {!!scan.earlier.length && (
        <Card>
          <CardContent>
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">Earlier scans of this patient ({scan.earlier.length})</summary>
              <ul className="mt-2 divide-y">
                {scan.earlier.map((r) => r.kind === "radiology" && (
                  <li key={r.recordId} className="py-2"><details><summary className="cursor-pointer">{r.content.test} · {dateTimeIn(new Date(r.content.performedAt), r.timezone)}</summary><ReportText content={r.content} /></details></li>
                ))}
              </ul>
            </details>
          </CardContent>
        </Card>
      )}
    </>
  );
}

function Editor({ scan }: { scan: Awaited<ReturnType<typeof openScan>> }) {
  const { content } = scan;
  return (
    <ReportEditor
      id={scan.order.request.id} version={scan.draft?.version ?? 0} templates={scan.templates} correcting={!!scan.signed} reason={scan.draft?.reason ?? ""}
      start={content ? { ...content, urgent: !!content.urgentAt } : { history: scan.history, technique: "", findings: "", impression: "", urgent: false }}
    />
  );
}
