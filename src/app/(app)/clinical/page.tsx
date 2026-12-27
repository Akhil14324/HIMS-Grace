import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { NoteText } from "@/modules/consultation/components/note-view";
import { ageText, asNote } from "@/modules/consultation/policy";
import { myRecentNotes, notesToSign, type NoteRow } from "@/modules/consultation/service";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";
import { answerReferral } from "@/modules/referrals/actions";
import { incomingReferrals, sentReferrals, type IncomingReferral } from "@/modules/referrals/service";
import { confirmOrders } from "@/modules/work/actions";
import { ordersToConfirm } from "@/modules/work/service";

export const metadata: Metadata = { title: "Clinical Management" };

const ANSWER = { SENT: "Waiting for an answer", ACCEPTED: "Accepted", DECLINED: "Declined" };

export default async function ClinicalPage() {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "encounter", "approve")) {
    return <AccessDenied title="Clinical Management" needs="This page lists a doctor's referrals, notes and orders. It needs the Doctor role." />;
  }
  const branch = await shownBranch(await myBranches(actor));
  const [incoming, unsigned, orders, sent, recent] = await Promise.all([
    incomingReferrals(actor), notesToSign(actor), ordersToConfirm(actor), sentReferrals(actor), myRecentNotes(actor),
  ]);
  return (
    <>
      {branch && <LiveRefresh topics={["queue", "order"]} branch={branch.id} />}
      <PageHeader title="Clinical Management" description="What waits for you beside today's patients">
        <Link className="text-sm underline" href="/opd">Today&apos;s patients</Link>
      </PageHeader>
      <Card>
        <CardHeader><CardTitle>Referrals to you and your departments ({incoming.length})</CardTitle></CardHeader>
        <CardContent>
          <ul className="divide-y text-sm" aria-label="Referrals to answer">
            {incoming.map((r) => <Incoming key={r.id} r={r} />)}
            {!incoming.length && <li className="text-muted-foreground">None waiting.</li>}
          </ul>
        </CardContent>
      </Card>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Notes to sign ({unsigned.length})</CardTitle></CardHeader>
          <CardContent><Notes rows={unsigned} label="Notes to sign" empty="Every note you started is signed." /></CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Orders to confirm ({orders.length})</CardTitle>
            <CardDescription>Entered by someone else in your name. The department is not waiting for this.</CardDescription>
          </CardHeader>
          <CardContent>
            {orders.length ? (
              <ActionForm action={confirmOrders} submit="Confirm chosen orders" className="flex flex-col items-start gap-2">
                <ul className="w-full divide-y text-sm" aria-label="Orders to confirm">
                  {orders.map((o) => (
                    <li key={o.id} className="py-1">
                      <label className="flex items-start gap-2">
                        <input type="checkbox" name="id" value={o.id} defaultChecked className="mt-1" />
                        <span>{o.service.name} · {o.patient ? `${o.patient.name}, ${o.patient.uhid}` : "Patient not open to you now"}{o.clinicalNote && ` · ${o.clinicalNote}`}
                          <span className="block text-muted-foreground">{o.number} · by {o.requestedBy.name}, {dateTimeIn(o.createdAt, o.branch.timezone)}</span></span>
                      </label>
                    </li>
                  ))}
                </ul>
              </ActionForm>
            ) : <p className="text-sm text-muted-foreground">Nothing to confirm.</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Referrals you sent</CardTitle><CardDescription>Last 30 days</CardDescription></CardHeader>
          <CardContent>
            <ul className="divide-y text-sm" aria-label="Referrals you sent">
              {sent.map((r) => (
                <li key={r.id} className="py-1">
                  <Badge variant={r.status === "DECLINED" ? "destructive" : "secondary"}>{ANSWER[r.status]}</Badge> {[r.patient.givenName, r.patient.familyName].filter(Boolean).join(" ")} to {r.toDepartment.name}{r.toDoctor && `, ${r.toDoctor.name}`}
                  <span className="block text-muted-foreground">{dateTimeIn(r.createdAt, r.visit.branch.timezone)} · {r.reason}{r.answerNote && ` · Answer: ${r.answerNote}`}</span>
                </li>
              ))}
              {!sent.length && <li className="text-muted-foreground">None.</li>}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Your recent notes</CardTitle></CardHeader>
          <CardContent><Notes rows={recent} label="Your recent notes" empty="You have not signed a note yet." /></CardContent>
        </Card>
      </div>
    </>
  );
}

function Notes({ rows, label, empty }: { rows: NoteRow[]; label: string; empty: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y text-sm" aria-label={label}>
      {rows.map((n) => (
        <li key={n.encounterId} className="py-1">
          <Link className="underline" href={n.open ? `/opd/encounters/${n.encounterId}` : `/clinical/notes/${n.encounterId}`}>{n.patient.name} · {n.patient.uhid}</Link>
          {!n.signed && n.open && <Badge variant="outline" className="ml-2">Consultation still open</Badge>}
          <span className="block text-muted-foreground">{dateTimeIn(n.at, n.zone)} · {n.department}{!!n.diagnoses.length && ` · ${n.diagnoses.join(", ")}`}</span>
        </li>
      ))}
    </ul>
  );
}

function Incoming({ r }: { r: IncomingReferral }) {
  const zone = r.visit.branch.timezone;
  return (
    <li className="flex flex-col gap-2 py-3" aria-label={`Referral ${r.number}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{[r.patient.givenName, r.patient.familyName].filter(Boolean).join(" ")}</span>
        <span className="text-muted-foreground">{ageText(r.patient.dateOfBirth, false)} · {r.patient.sex.toLowerCase()} · {r.patient.uhid}</span>
        {r.urgency !== "ROUTINE" && <Badge variant="destructive">{r.urgency === "URGENT" ? "Urgent" : "Emergency"}</Badge>}
        <Badge variant={r.forMe ? "default" : "outline"}>{r.forMe ? "To you" : r.toDoctor ? `To ${r.toDoctor.name}` : `To ${r.toDepartment.name}`}</Badge>
      </div>
      <p>{r.reason}{r.notes && ` · ${r.notes}`}</p>
      <p className="text-muted-foreground">From {r.fromDoctor.name}, {r.encounter.department.name}, {dateTimeIn(r.createdAt, zone)}{!!r.encounter.diagnoses.length && ` · ${r.encounter.diagnoses.map((d) => d.description).join(", ")}`}</p>
      {r.records.map((d) => (
        <details key={d.id}>
          <summary className="cursor-pointer underline">{d.name}, {dateTimeIn(d.at, zone)}</summary>
          <div className="mt-1 border-l pl-3">{d.note ? <NoteText note={asNote(d.note)} /> : <p>{d.signed ? "Open it from the patient's record after accepting." : "Not signed yet."}</p>}</div>
        </details>
      ))}
      <div className="flex flex-wrap items-end gap-4">
        <ActionForm action={answerReferral} hidden={{ id: r.id, answer: "accept" }} submit="Accept" />
        <details>
          <summary className="cursor-pointer underline">Decline</summary>
          <ActionForm action={answerReferral} hidden={{ id: r.id, answer: "decline" }} submit="Decline referral" variant="outline" className="mt-1 flex flex-wrap items-end gap-2">
            <TextField label="Reason for declining" name="note" required maxLength={300} />
          </ActionForm>
        </details>
      </div>
    </li>
  );
}
