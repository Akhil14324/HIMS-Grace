import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { CheckField } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { AreaField, Choose, Empty, Labels, Links, More, row, Section } from "@/components/shared/sections";
import { Badge } from "@/components/ui/badge";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { dateTimeIn, localParts } from "@/modules/appointments/policy";
import * as actions from "@/modules/blood/actions";
import { COMPONENT_LABEL, GROUP_LABEL, needsMatch, REQUEST_LABEL } from "@/modules/blood/policy";
import { getBloodRequest, seesBlood } from "@/modules/blood/service";
import { requireUser } from "@/modules/identity/service";
import { getPatient } from "@/modules/patients/service";
import { settingOf } from "@/modules/settings/service";

export const metadata: Metadata = { title: "Blood request" };

export default async function BloodRequestPage({ params }: PageProps<"/laboratory/blood/requests/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const r = seesBlood(actor) ? await getBloodRequest(actor, (await params).id) : null;
  if (!r) return <AccessDenied title="Blood request" needs="This request does not exist, or the patient is not in your care." />;
  const zone = r.branch.timezone, open = r.status === "REQUESTED", match = needsMatch(r.component), day = (at: Date) => localParts(at, zone).date;
  const [languages, patient] = r.doctor && open && !r.consent ? await Promise.all([settingOf("registration.languages", { hospitalId: r.branch.hospitalId }), getPatient(actor, r.patientId)]) : [[], null];
  const early = !r.patientGroup, out = r.bloodIssues.filter((i) => !i.returnedAt);
  const issueForm = (unitId: string, number: string, reason: boolean) => (
    <ActionForm action={actions.issueUnit} hidden={{ id: r.id, unitId }} submit={`Give out ${number}`} keep className={row}>
      <TextField label="Who takes it to the ward" name="takenBy" required maxLength={120} />
      {reason && <TextField label="Why this bag is given" name="reason" required maxLength={300} className="w-72 max-w-full" />}
    </ActionForm>
  );
  return (
    <>
      <PageHeader title={r.patient ? r.patient.name : "Blood request"} description={[r.patient?.uhid, r.number, `asked by ${r.orderedBy.name}, ${r.encounter.department.name}`].filter(Boolean).join(" · ")}><Links label="Blood" links={[["/laboratory/blood", "Blood"], permits(actor, "patient", "read") && [`/patients/${r.patientId}`, "Patient record"]]} /></PageHeader>
      <LiveRefresh topics={["blood"]} branch={r.branchId} />
      <Section title={`${r.units} × ${COMPONENT_LABEL[r.component].toLowerCase()}`}>
        <p className="flex flex-wrap items-center gap-2"><Badge variant={open ? "default" : "outline"}>{REQUEST_LABEL[r.status]}</Badge>{r.urgency !== "ROUTINE" && <Badge variant="destructive">{r.urgency === "URGENT" ? "Urgent" : "Emergency"}</Badge>}
          <span className="font-medium">{r.patientGroup ? `Patient is ${GROUP_LABEL[r.patientGroup]}` : "Patient's group not tested yet"}</span></p>
        <p className="whitespace-pre-wrap">{r.reason}</p>
        <p className="text-muted-foreground">Asked {dateTimeIn(r.createdAt, zone)}{r.neededAt && `, needed by ${dateTimeIn(r.neededAt, zone)}`} · {r.consent ? `consent taken by ${r.consent.obtainedBy.name}` : "no consent recorded yet"}</p>
        {r.closeReason && <p>Closed: {r.closeReason}</p>}
      </Section>

      {r.doctor && !r.keeps && open && !r.consent && patient && (
        <Section title="Consent for the transfusion" note="Needed before the first bag is started, except in an emergency.">
          <ActionForm action={actions.giveConsent} hidden={{ id: r.id }} submit="Record consent" keep className={row}>
            <SelectField label="Given by" name="giver" required defaultValue=""><option value="" disabled>Choose…</option><option value="PATIENT">The patient</option>{patient.contacts.filter((c) => c.isGuardian).map((c) => <option key={c.id} value={c.id}>{c.name} ({c.relationship})</option>)}</SelectField>
            <SelectField label="Language" name="language">{languages.map((l) => <option key={l}>{l}</option>)}</SelectField>
            <CheckField label="I explained the benefits, risks and alternatives, and the signed form is in the file" name="explained" required />
          </ActionForm>
        </Section>
      )}

      {r.keeps && open && (
        <Section title="1. The patient's blood group" note="From a new sample with the patient's name and Patient ID on it.">
          {r.earlier && <p role="note" className={r.patientGroup && r.earlier !== r.patientGroup ? "font-medium text-destructive" : ""}>An earlier request says {GROUP_LABEL[r.earlier]}.</p>}
          {out.length ? <Empty>Blood was given out, so the group stays.</Empty> : (
            <ActionForm action={actions.recordGroup} hidden={{ id: r.id, version: r.version }} submit={r.patientGroup ? "Correct the group" : "Save the group"} variant={r.patientGroup ? "outline" : "default"} keep className={row}>
              <SelectField label="Tested group" name="group" required defaultValue={r.patientGroup ?? ""}><option value="" disabled>Choose…</option><Labels of={GROUP_LABEL} /></SelectField>
              {r.mayOverrule && r.earlier && <CheckField label="It differs from the earlier test: I checked a second sample" name="confirmed" />}
            </ActionForm>
          )}
        </Section>
      )}
      {r.keeps && open && (
        <Section title={match ? "2. Match a bag" : "2. Keep a bag for the patient"} note={early ? "Test the group first. In an emergency a bag that suits everybody can be given out below." : "Only bags that may be given to this patient are listed: the same group first, O negative last."}>
          {r.patientGroup && (r.stock.length ? (
            <ActionForm action={actions.reserveUnit} hidden={{ id: r.id }} submit={match ? "Save the result" : "Keep this bag"} keep="until-saved" className={row}>
              <SelectField label="Bag" name="unitId" required defaultValue=""><option value="" disabled>Choose…</option>{r.stock.map((u) => <option key={u.id} value={u.id}>{u.number} · {GROUP_LABEL[u.group]} · until {day(u.expiresAt)}{u.verdict === "REASON" ? " · groups differ" : ""}</option>)}</SelectField>
              {match && <SelectField label="Cross-match" name="result" required defaultValue=""><option value="" disabled>Choose…</option><option value="yes">Matches</option><option value="no">Does not match</option></SelectField>}
              <TextField label="Note" name="note" maxLength={300} />
            </ActionForm>
          ) : <p>No bag in stock may be given to this patient.</p>)}
          {!!r.crossmatches.length && <More label={`Results (${r.crossmatches.length})`}><ul>{r.crossmatches.map((c) => <li key={c.id}>{c.unit.number}: {c.compatible ? "matches" : "does not match"} · {c.testedBy.name}, {dateTimeIn(c.createdAt, zone)}{c.note && ` · ${c.note}`}</li>)}</ul></More>}
        </Section>
      )}
      {r.keeps && open && (
        <Section title="3. Give out">
          {r.reserved.map((u) => (
            <div key={u.id} className="flex flex-col gap-2 border-b pb-3 last:border-0">
              <p><span className="font-mono">{u.number}</span> · <span className="font-medium">{GROUP_LABEL[u.group]}</span> · until {day(u.expiresAt)} {match && !u.matched && <Badge variant="destructive">Match again: the result is too old</Badge>}</p>
              {issueForm(u.id, u.number, (match && !u.matched) || (r.stock.find((s) => s.id === u.id)?.verdict === "REASON") || (!!r.patientGroup && r.patientGroup.endsWith("NEG") && u.group.endsWith("POS")))}
              <ActionForm action={actions.releaseUnit} hidden={{ id: r.id, unitId: u.id }} submit="Not needed: back into stock" variant="outline" />
            </div>
          ))}
          {!r.reserved.length && <Empty>No bag is kept for this patient yet.</Empty>}
          {r.urgency === "EMERGENCY" && !!r.stock.length && (
            <More label="Emergency: give out before matching" open={early}>
              <p className="font-medium">Only when waiting is more dangerous. Take a sample first, and match the bag afterwards.</p>
              {r.stock.slice(0, 5).map((u) => <div key={u.id} className="flex flex-col gap-1"><p>{u.number} · {GROUP_LABEL[u.group]}</p>{issueForm(u.id, u.number, true)}</div>)}
            </More>
          )}
        </Section>
      )}

      <Section title={`Bags given out (${r.bloodIssues.length})`}>
        {r.bloodIssues.map((i) => (
          <div key={i.id} className="flex flex-col gap-2 border-b pb-3 last:border-0">
            <p className="flex flex-wrap items-center gap-2"><Badge variant={i.reaction ? "destructive" : "outline"}>{i.returnedAt ? "Came back" : i.reaction ? "Reaction" : i.finishedAt ? "Transfused" : i.startedAt ? "Running" : "With the ward"}</Badge>
              <span className="font-mono">{i.unit.number}</span><span className="font-medium">{GROUP_LABEL[i.unit.group]}</span><Link className="underline" prefetch={false} href={`/print/blood/${i.id}`}>Print slip</Link></p>
            <p className="text-muted-foreground">{i.number} · given to {i.takenBy} by {i.issuedBy.name}, {dateTimeIn(i.createdAt, zone)}{i.startedAt && ` · started ${dateTimeIn(i.startedAt, zone)}`}{i.finishedAt && ` · ended ${dateTimeIn(i.finishedAt, zone)}`}{i.givenMl !== null && ` · ${i.givenMl} ml`}</p>
            {i.exceptionReason && <p>Reason: {i.exceptionReason}</p>}{i.reactionDetails && <p className="font-medium">Reaction: {i.reactionDetails}</p>}{i.returnReason && <p>Came back: {i.returnReason}</p>}
            {r.ward && !i.returnedAt && !i.startedAt && (
              <ActionForm action={actions.startTransfusion} hidden={{ id: i.id }} submit="Start the transfusion" keep className={row}>
                <p className="basis-full font-medium">Two people compare the bag, this page and the patient&apos;s wristband.</p>
                <TextField label="Type the number on the bag" name="sameNumber" required maxLength={60} /><SelectField label="Who checked it with you" name="checkedById" required defaultValue=""><Choose rows={r.checkers} /></SelectField>
              </ActionForm>
            )}
            {r.ward && i.startedAt && !i.finishedAt && (
              <ActionForm action={actions.finishTransfusion} hidden={{ id: i.id }} submit="End the transfusion" keep className={row}>
                <TextField label="Amount given in ml" name="givenMl" type="number" min={0} max={1000} defaultValue={i.unit.volumeMl ?? ""} className="w-36" />
                <SelectField label="Was there a reaction?" name="reaction" required defaultValue=""><option value="" disabled>Choose…</option><option value="no">No</option><option value="yes">Yes: stopped or treated</option></SelectField>
                <AreaField label="If yes: what happened, and what was done" name="details" rows={2} maxLength={1000} />
              </ActionForm>
            )}
            {r.keeps && !i.returnedAt && !i.startedAt && <More label="It comes back unused"><ActionForm action={actions.takeBackUnit} hidden={{ id: i.id }} submit="Take back" variant="outline" className={row}><TextField label="Why" name="reason" required maxLength={300} /></ActionForm></More>}
          </div>
        ))}
        {!r.bloodIssues.length && <Empty>None yet.</Empty>}
      </Section>
      {open && (r.keeps || r.doctor) && <Section title="No more is needed"><ActionForm action={actions.closeRequest} hidden={{ id: r.id }} submit="Close the request" variant="outline" className={row}><TextField label="Reason" name="reason" required maxLength={300} className="w-72 max-w-full" /></ActionForm></Section>}
    </>
  );
}
