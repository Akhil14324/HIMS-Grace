/** The papers of a surgery on its page: each shows what is recorded, and a form to those who may write it. */
import { randomUUID } from "node:crypto";
import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import type { ChecklistStage } from "@/generated/prisma/enums";
import { dateTimeIn, timeIn } from "@/modules/appointments/policy";

import * as actions from "../actions";
import { PRE_INDUCTION, type GivenMedicine, type Papers } from "../clinical";
import { AIRWAY, ANAESTHESIA_LABEL, CONSENT_BY, CONSENTS, FITNESS, implantText, needsAnaesthetist, RISK_GRADES, STAGES, surgeryNames, type Implant, type TeamRole, type TheatreConsent } from "../policy";
import type { getBooking } from "../service";

export interface PaperProps { b: NonNullable<Awaited<ReturnType<typeof getBooking>>>; papers: Papers; me: string }
type Paper = Papers["note"];
type Values = Record<string, unknown>;
const has = (b: PaperProps["b"], ...roles: TeamRole[]) => roles.some((r) => b.works.roles.includes(r));
const str = (v: unknown) => (typeof v === "string" ? v : "");
const column = "flex flex-col items-start gap-3";

export const Section = ({ title, badge, children }: { title: string; badge?: React.ReactNode; children: React.ReactNode }) => (
  <Card><CardHeader><CardTitle className="flex flex-wrap items-center gap-2">{title}{badge}</CardTitle></CardHeader><CardContent className="flex flex-col gap-3 text-sm">{children}</CardContent></Card>
);
const Area = ({ label, name, value, rows = 2 }: { label: string; name: string; value?: unknown; rows?: number }) => (
  <label className="flex w-full max-w-2xl flex-col gap-1 font-medium">{label}<Textarea name={name} defaultValue={str(value)} rows={rows} maxLength={2000} className="font-normal" /></label>
);
const Tick = ({ name, children, defaultChecked }: { name: string; children: React.ReactNode; defaultChecked?: boolean }) => (
  <label className="flex items-start gap-2"><input type="checkbox" name={name} defaultChecked={defaultChecked} className="mt-1" /><span>{children}</span></label>
);
const Facts = ({ rows }: { rows: [string, unknown][] }) => (
  <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">{rows.filter(([, v]) => v).map(([l, v]) => <div key={l}><dt className="text-xs text-muted-foreground">{l}</dt><dd className="whitespace-pre-wrap">{String(v)}</dd></div>)}</dl>
);

/** A signed document with its earlier versions, then the draft form for its author. */
function SignedPaper({ paper, zone, facts, form, me, mayWrite, empty }: { paper: Paper; zone: string; facts: (c: Values) => [string, unknown][]; form: (c: Values) => React.ReactNode; me: string; mayWrite: boolean; empty: string }) {
  const { signed, draft } = paper;
  const earlier = paper.versions.filter((v) => v.status === "SIGNED" && v.id !== signed?.id);
  const theirs = draft && draft.authorId !== me;
  return (
    <>
      {signed ? <><Facts rows={facts(signed.content as Values)} /><p className="text-muted-foreground">Signed by {signed.signedBy?.name}, {dateTimeIn(signed.signedAt!, zone)}{signed.number > 1 && ` · corrected: ${signed.reason}`}</p></> : <p className="text-muted-foreground">{empty}</p>}
      {!!earlier.length && (
        <details><summary className="cursor-pointer underline">Earlier versions</summary>{earlier.map((v) => <div key={v.id} className="mt-3 border-l-2 pl-3"><Facts rows={facts(v.content as Values)} /><p className="text-muted-foreground">Signed by {v.signedBy?.name}, {dateTimeIn(v.signedAt!, zone)}</p></div>)}</details>
      )}
      {theirs && <p>{draft.author.name} has a draft of this open.</p>}
      {mayWrite && !theirs && (signed && !draft
        ? <details><summary className="cursor-pointer underline">Correct it</summary><div className="mt-3">{form(signed.content as Values)}</div></details>
        : form((draft?.content ?? {}) as Values))}
    </>
  );
}
const signing = (paper: Paper) => ({ version: paper.draft?.version ?? 0, signed: paper.signed?.number ?? 0 });
const SignTick = ({ paper }: { paper: Paper }) => <>
  {paper.signed && <TextField label="Reason for the correction" name="reason" required maxLength={300} defaultValue={paper.draft?.reason ?? ""} className="w-72 max-w-full" />}
  <Tick name="sign">Sign: it is complete and correct. A signed version cannot be changed, only corrected.</Tick>
</>;

export function Assessment({ b, papers, me }: PaperProps) {
  const paper = papers.assessment;
  const fitness = papers.readiness.fitness as keyof typeof FITNESS | null;
  return (
    <Section title="Pre-anaesthesia assessment" badge={fitness && <Badge variant={fitness === "NOT_FIT" ? "destructive" : "secondary"}>{FITNESS[fitness]}</Badge>}>
      <SignedPaper paper={paper} zone={b.branch.timezone} me={me} mayWrite={has(b, "ANAESTHETIST") && b.status !== "COMPLETED" && b.status !== "CANCELLED"} empty="Not signed yet."
        facts={(c) => [["Outcome", FITNESS[c.outcome as keyof typeof FITNESS]], ["Conditions", c.conditions], ["History", c.history], ["Examination", c.examination], ["Airway", c.airway], ["Risk grade", c.riskGrade], ["Plan", c.plan]]}
        form={(c) => (
          <ActionForm action={actions.saveAssessment} hidden={{ id: b.id, ...signing(paper) }} submit="Save assessment" keep className={column}>
            <Area label="History" name="history" value={c.history} /><Area label="Examination" name="examination" value={c.examination} />
            <div className="flex flex-wrap gap-3">
              <SelectField label="Airway" name="airway" defaultValue={str(c.airway)}><option value="">Choose…</option>{AIRWAY.map((a) => <option key={a}>{a}</option>)}</SelectField>
              <SelectField label="Risk grade" name="riskGrade" defaultValue={str(c.riskGrade)}><option value="">Choose…</option>{RISK_GRADES.map((a) => <option key={a}>{a}</option>)}</SelectField>
              <SelectField label="Outcome" name="outcome" defaultValue={str(c.outcome)}><option value="">Choose…</option>{Object.entries(FITNESS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectField>
            </div>
            <Area label="Conditions, or why not fit" name="conditions" value={c.conditions} /><Area label="Plan for anaesthesia" name="plan" value={c.plan} />
            <SignTick paper={paper} />
          </ActionForm>
        )} />
    </Section>
  );
}

export function Consents({ b, papers, guardians, minor }: PaperProps & { guardians: { id: string; name: string; relationship: string }[]; minor: boolean }) {
  const kinds = b.status === "CANCELLED" || b.status === "COMPLETED" ? [] : (Object.keys(CONSENTS) as TheatreConsent[]).filter((k) => has(b, ...CONSENT_BY[k]) && (k !== "ANAESTHESIA" || b.anaesthesia !== "NONE"));
  const surgeries = surgeryNames(b.surgeryBookingProcedures);
  return (
    <Section title="Consents">
      <ul className="divide-y" aria-label="Consents given">
        {papers.consents.map((c) => (
          <li key={c.id} className="py-2"><span className="font-medium">{CONSENTS[c.kind as TheatreConsent]}</span>: {c.procedure}
            <span className="block text-muted-foreground">Given by {c.contact ? `${c.contact.name} (${c.contact.relationship})` : "the patient"}, in {c.language} · obtained by {c.obtainedBy.name}, {dateTimeIn(c.createdAt, b.branch.timezone)}</span></li>
        ))}
        {!papers.consents.length && <li className="py-2 text-muted-foreground">None recorded.</li>}
      </ul>
      {!!papers.consents.length && !papers.readiness.surgeryConsent && <p>The consent for surgery does not cover every surgery on this booking. A new one is needed.</p>}
      <p className="flex flex-wrap gap-x-4 gap-y-1">Print form: {(Object.keys(CONSENTS) as TheatreConsent[]).map((k) => <Link key={k} prefetch={false} className="underline" href={`/print/theatre/${b.id}/consent-${k.toLowerCase()}`}>{CONSENTS[k]}</Link>)}</p>
      {!!kinds.length && (
        <details open={!papers.consents.length}>
          <summary className="cursor-pointer underline">Record a consent</summary>
          <ActionForm action={actions.giveConsent} hidden={{ id: b.id }} submit="Record consent" keep className={`mt-3 ${column}`}>
            <div className="flex flex-wrap gap-3">
              <SelectField label="Consent for" name="kind">{kinds.map((k) => <option key={k} value={k}>{CONSENTS[k]}</option>)}</SelectField>
              <SelectField label="Language" name="language" required>{papers.languages.map((l) => <option key={l}>{l}</option>)}</SelectField>
              <SelectField label="Given by" name="giver" required defaultValue=""><option value="" disabled>Choose…</option>{!minor && <option value="PATIENT">The patient</option>}{guardians.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.relationship})</option>)}</SelectField>
            </div>
            {minor && <p>The patient is under 18, so a guardian gives consent.{!guardians.length && " Add the guardian on the patient's record first."}</p>}
            <TextField label="Procedure" name="procedure" required maxLength={300} defaultValue={surgeries} className="w-96 max-w-full" />
            <Tick name="risksExplained">I explained the risks, the benefits, the alternatives and who will do it, and the signed form is in the file.</Tick>
          </ActionForm>
        </details>
      )}
    </Section>
  );
}

export function Checklist({ b, papers, stage, open }: PaperProps & { stage: ChecklistStage; open: boolean }) {
  const done = papers.checks.find((c) => c.stage === stage);
  return (
    <Section title={`Safety checklist: ${STAGES[stage].title.toLowerCase()}`} badge={<Badge variant={done ? "secondary" : "outline"}>{done ? "Done" : "Not done"}</Badge>}>
      {done && (
        <details><summary className="cursor-pointer">{done.by}, {dateTimeIn(done.createdAt, b.branch.timezone)}</summary>
          <ul className="mt-2">{done.answers.map((a) => <li key={a.question}>{a.question}: {a.answer === "YES" ? "Yes" : "Not applicable"}{a.note && ` · ${a.note}`}</li>)}</ul></details>
      )}
      {!done && open && b.works.any && (
        <ActionForm action={actions.recordChecklist} hidden={{ id: b.id, stage }} submit="Record checklist" keep className={column}>
          {papers.questions[stage].map((q, i) => (
            <fieldset key={q} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 border-b pb-2">
              <legend className="float-left mr-4 min-w-60 font-medium">{q}</legend>
              <input type="hidden" name={`question${i}`} value={q} />
              <label className="flex items-center gap-1"><input type="radio" name={`answer${i}`} value="YES" required /> Yes</label>
              <label className="flex items-center gap-1"><input type="radio" name={`answer${i}`} value="NA" /> Not applicable</label>
              <input name={`note${i}`} aria-label={`Note: ${q}`} placeholder="Note" maxLength={200} className="h-8 w-48 rounded-md border border-input bg-background px-2" />
            </fieldset>
          ))}
        </ActionForm>
      )}
      {!done && !(open && b.works.any) && <p className="text-muted-foreground">Not recorded.</p>}
    </Section>
  );
}

export function AnaesthesiaSheet({ b, papers, now }: PaperProps & { now: string }) {
  const { sheet } = papers;
  const zone = b.branch.timezone;
  const medicines = (sheet?.medicines ?? []) as unknown as GivenMedicine[];
  const before = (sheet?.preInduction ?? {}) as Record<string, string>;
  const mayWrite = !sheet?.signedAt && (b.status === "IN_THEATRE" || b.status === "RECOVERY") && has(b, "ANAESTHETIST", ...(needsAnaesthetist(b.anaesthesia) ? [] : ["SURGEON" as const]));
  return (
    <Section title="Anaesthesia record" badge={sheet && <Badge variant="secondary">{sheet.signedAt ? "Signed" : "Open"}</Badge>}>
      {!sheet && !mayWrite && <p className="text-muted-foreground">Not started.</p>}
      {sheet && !mayWrite && <>
        <Facts rows={[["Anaesthesia", ANAESTHESIA_LABEL[sheet.type]], ...Object.entries(PRE_INDUCTION).map(([k, l]): [string, unknown] => [l, before[k]]), ["Events", sheet.events], ["State afterwards", sheet.afterStatus], ["Fit to leave recovery", sheet.fitToLeaveAt && dateTimeIn(sheet.fitToLeaveAt, zone)]]} />
        {!!medicines.length && <ul aria-label="Medicines given">{medicines.map((m, i) => <li key={i}>{m.at} {m.name}, {m.dose}</li>)}</ul>}
        <p className="text-muted-foreground">{sheet.anaesthetist.name}{sheet.signedAt && `, signed ${dateTimeIn(sheet.signedAt, zone)}`}</p>
      </>}
      {mayWrite && (
        <ActionForm key={medicines.length} action={actions.saveAnaesthesia} hidden={{ id: b.id, version: sheet?.version ?? 0 }} submit="Save record" keep className={column}>
          <SelectField label="Anaesthesia given" name="type" defaultValue={sheet?.type ?? b.anaesthesia}>{Object.entries(ANAESTHESIA_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectField>
          <fieldset className="flex flex-wrap gap-3"><legend className="mb-1 font-medium">Just before anaesthesia</legend>
            {Object.entries(PRE_INDUCTION).map(([k, l]) => <TextField key={k} label={l} name={k} defaultValue={before[k] ?? ""} maxLength={300} className={k === "remarks" ? "w-72 max-w-full" : "w-28"} />)}</fieldset>
          <fieldset className="flex flex-col gap-2"><legend className="mb-1 font-medium">Medicines given</legend>
            {[...medicines, ...Array.from({ length: 3 }, () => ({ name: "", dose: "", at: "" }))].map((m, i) => (
              <div key={i} className="flex flex-wrap gap-2">
                <TextField label="Medicine" name={`name${i}`} defaultValue={m.name} maxLength={120} /><TextField label="Dose" name={`dose${i}`} defaultValue={m.dose} maxLength={60} className="w-28" /><TextField label="Time" name={`at${i}`} type="time" defaultValue={m.at} className="w-28" />
              </div>
            ))}<p className="text-muted-foreground">Save to get more lines. The time now is {now}.</p></fieldset>
          <Area label="Events during anaesthesia" name="events" value={sheet?.events} /><Area label="State after anaesthesia" name="afterStatus" value={sheet?.afterStatus} />
          <Tick name="fitToLeave" defaultChecked={!!sheet?.fitToLeaveAt}>Fit to leave recovery</Tick>
          {b.status === "RECOVERY" && <Tick name="sign">Sign: the record is complete. It cannot be changed afterwards.</Tick>}
        </ActionForm>
      )}
    </Section>
  );
}

export function TheatreNote({ b, papers, me }: PaperProps) {
  const paper = papers.note;
  const implants = (c: Values) => (c.implants ?? []) as Implant[];
  const started = b.status !== "BOOKED" && b.status !== "CANCELLED";
  return (
    <Section title="Theatre note" badge={paper.signed && <Badge variant="secondary">Signed</Badge>}>
      {paper.signed && <Link prefetch={false} className="underline" href={`/print/theatre/${b.id}/note`}>Print the note</Link>}
      <SignedPaper paper={paper} zone={b.branch.timezone} me={me} mayWrite={started && has(b, "SURGEON")} empty={started ? "Not signed yet." : "Written once the surgery has started."}
        facts={(c) => noteFacts(c)}
        form={(c) => (
          <ActionForm action={actions.saveNote} hidden={{ id: b.id, ...signing(paper) }} submit="Save note" keep className={column}>
            <div className="flex flex-wrap gap-3">
              <TextField label="First cut" name="firstCut" type="time" defaultValue={str(c.firstCut)} className="w-32" /><TextField label="Blood loss in ml" name="bloodLossMl" inputMode="numeric" defaultValue={str(c.bloodLossMl)} className="w-32" />
            </div>
            <Area label="Procedure done" name="procedure" value={c.procedure ?? surgeryNames(b.surgeryBookingProcedures)} /><Area label="Findings" name="findings" value={c.findings} rows={3} />
            <fieldset className="flex flex-col gap-2"><legend className="mb-1 font-medium">Implants, if any</legend>
              {[...implants(c), { name: "", batch: "" }, { name: "", batch: "" }].map((m: Implant, i) => (
                <div key={i} className="flex flex-wrap gap-2"><TextField label="Implant" name={`name${i}`} defaultValue={m.name} maxLength={200} className="w-64" /><TextField label="Batch number" name={`batch${i}`} defaultValue={m.batch} maxLength={100} className="w-40" /><TextField label="Serial number" name={`serial${i}`} defaultValue={m.serial} maxLength={100} className="w-40" /></div>
              ))}</fieldset>
            <Area label="Specimen, if any" name="specimen" value={c.specimen} rows={1} /><Area label="Diagnosis after surgery" name="diagnosisAfter" value={c.diagnosisAfter ?? b.diagnosis} />
            <Area label="Plan after surgery" name="plan" value={c.plan} rows={3} />
            <SignTick paper={paper} />
          </ActionForm>
        )} />
    </Section>
  );
}
export const noteFacts = (c: Values): [string, unknown][] => [
  ["Procedure done", c.procedure], ["First cut", c.firstCut], ["Findings", c.findings], ["Blood loss", c.bloodLossMl && `${c.bloodLossMl} ml`],
  ["Implants", ((c.implants ?? []) as Implant[]).map(implantText).join("\n")], ["Specimen", c.specimen], ["Diagnosis after surgery", c.diagnosisAfter], ["Plan after surgery", c.plan],
];

export function Specimens({ b, tests, sent }: { b: PaperProps["b"]; tests: { id: string; name: string }[]; sent: { id: string; number: string; service: { name: string }; clinicalNote: string | null }[] }) {
  return (
    <Section title="Specimens sent">
      <ul aria-label="Specimens sent">{sent.map((s) => <li key={s.id}>{s.number} · {s.service.name} · {s.clinicalNote}</li>)}{!sent.length && <li className="text-muted-foreground">None sent.</li>}</ul>
      {b.works.any && (
        <details><summary className="cursor-pointer underline">Send a specimen to the laboratory</summary>
          <ActionForm key={sent.length} action={actions.sendSpecimen} hidden={{ id: b.id, key: randomUUID() }} submit="Send" keep className="mt-2 flex flex-wrap items-end gap-2">
            <TextField label="Specimen" name="specimen" required maxLength={200} />
            <SelectField label="Test" name="serviceId" required defaultValue=""><option value="" disabled>Choose…</option>{tests.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>
            <SelectField label="Priority" name="priority"><option value="ROUTINE">Routine</option><option value="URGENT">Urgent</option></SelectField>
          </ActionForm></details>
      )}
    </Section>
  );
}

export function ItemsUsed({ b, stores }: { b: PaperProps["b"]; stores: { id: string; name: string; items: { id: string; name: string; unit: string; quantity: string }[] }[] }) {
  return (
    <Section title="Items used">
      <ul aria-label="Items used">
        {b.items.flatMap((s) => s.pharmacySaleLines.map((l) => <li key={l.id}>{l.item.name}, batch {l.batch.batchNumber}: {String(l.quantity)} {l.item.unit} <span className="text-muted-foreground">· {s.number}, {timeIn(s.createdAt, b.branch.timezone)}</span></li>))}
        {!b.items.length && <li className="text-muted-foreground">None recorded.</li>}
      </ul>
      {stores.map((store) => (
        <details key={store.id}><summary className="cursor-pointer underline">Record items from {store.name}</summary>
          {store.items.length ? (
            <ActionForm key={b.items.length} action={actions.useItems} hidden={{ id: b.id, storeId: store.id, key: randomUUID() }} submit="Record items" keep className={`mt-2 ${column}`}>
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="flex flex-wrap items-end gap-2">
                  <SelectField label={`Item ${i + 1}`} name={`itemId${i}`} defaultValue="" className="h-9 w-72 max-w-full rounded-md border border-input bg-background px-2 text-sm font-normal"><option value="">—</option>{store.items.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.quantity} {t.unit} left)</option>)}</SelectField>
                  <TextField label="Quantity" name={`quantity${i}`} inputMode="decimal" maxLength={10} className="w-24" />
                </div>
              ))}
            </ActionForm>
          ) : <p className="mt-2 text-muted-foreground">This store is empty.</p>}
        </details>
      ))}
    </Section>
  );
}
