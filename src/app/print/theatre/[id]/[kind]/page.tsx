import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { ageOn } from "@/modules/patients/policy";
import { getPatient } from "@/modules/patients/service";
import { Paper } from "@/modules/printing/components/paper";
import { countCopy, letterheadOf } from "@/modules/printing/service";
import { papersOf } from "@/modules/theatre/clinical";
import { noteFacts } from "@/modules/theatre/components/papers";
import { ANAESTHESIA_LABEL, CONSENTS, TEAM_ROLES, type TeamRole, type TheatreConsent } from "@/modules/theatre/policy";
import { getBooking, mayOpenTheatre } from "@/modules/theatre/service";

/** The title becomes the PDF's file name, so it carries no patient name. */
export const metadata: Metadata = { title: "Theatre print" };

const Facts = ({ rows }: { rows: [string, unknown][] }) => <dl className="grid grid-cols-2 gap-x-6 gap-y-2">{rows.map(([label, value]) => <div key={label}><dt className="text-xs">{label}</dt><dd className="whitespace-pre-wrap font-medium">{value ? String(value) : "—"}</dd></div>)}</dl>;
const Lines = ({ names }: { names: string[] }) => <div className="grid grid-cols-2 gap-x-10 gap-y-14 pt-14">{names.map((n) => <p key={n} className="border-t border-black pt-1">{n}</p>)}</div>;

export default async function TheatrePrint({ params }: PageProps<"/print/theatre/[id]/[kind]">) {
  await requireUser();
  const actor = await requireActor();
  const { id, kind } = await params;
  const consent = (Object.keys(CONSENTS) as TheatreConsent[]).find((k) => kind === `consent-${k.toLowerCase()}`);
  if (!consent && kind !== "note") notFound();
  const denied = (needs: string) => <main className="p-6"><AccessDenied title="Theatre print" needs={needs} /></main>;
  if (!mayOpenTheatre(actor)) return denied("Theatre papers are open to doctors and nurses.");
  const [b, papers] = await Promise.all([getBooking(actor, id), papersOf(actor, id)]);
  const patient = b && await getPatient(actor, b.patientId);
  if (!b || !papers || !patient) return denied("This booking does not exist, or the patient is not in your care.");
  const note = papers.note.signed;
  if (!consent && !note) return denied("The theatre note is not signed yet.");

  const zone = b.branch.timezone, back = { href: `/operation-theatre/${id}`, label: "Back to the surgery" };
  const who: [string, unknown][] = [["Patient", [patient.givenName, patient.familyName].filter(Boolean).join(" ")], ["Patient ID", patient.uhid], ["Age and sex", `${patient.dateOfBirth ? `${ageOn(patient.dateOfBirth, new Date())} years` : "Age not known"}, ${patient.sex.toLowerCase()}`], [b.admission ? "Admission" : "Visit", b.admission?.number ?? b.visit.visitNumber]];
  const surgeries = b.surgeryBookingProcedures.map((p) => p.surgery.service.name).join(", ");
  const team = b.surgeryTeamMembers.map((m) => `${TEAM_ROLES[m.role as TeamRole]}: ${m.user.name}`).join("\n");

  if (consent) {
    const given = papers.consents.filter((c) => c.kind === consent).at(-1);
    const doctor = b.surgeryTeamMembers.find((m) => m.role === (consent === "ANAESTHESIA" ? "ANAESTHETIST" : "SURGEON"))?.user.name;
    const copy = await countCopy(actor, "consent-form", id, { patientId: b.patientId, branchId: b.branchId });
    return (
      <Paper letterhead={await letterheadOf(b.branchId, "consent-form")} title={`Consent: ${CONSENTS[consent].toLowerCase()}`} copy={copy > 1 && given ? copy : 1} back={back}>
        <Facts rows={[...who, ["Procedure", given?.procedure ?? (consent === "ANAESTHESIA" ? `${ANAESTHESIA_LABEL[b.anaesthesia]} anaesthesia for ${surgeries}` : consent === "BLOOD" ? `Blood transfusion, if needed, for ${surgeries}` : surgeries)], ["Doctor", given?.obtainedBy.name ?? doctor], ["Language", given?.language ?? "________________"], ["Planned for", dateTimeIn(b.scheduledStart, zone)]]} />
        <p>The doctor named above has explained to me, in a language I understand, what will be done and why, who will do it, its benefits, its risks, the other choices I have, and what may happen without it. My questions were answered. I know that I may change my mind before it starts.</p>
        <div><p>Risks explained that matter most for this patient:</p>{[1, 2, 3].map((i) => <p key={i} className="border-b border-black pt-6" />)}</div>
        {given && <p>Recorded in the system on {dateTimeIn(given.createdAt, zone)}, given by {given.contact ? `${given.contact.name} (${given.contact.relationship})` : "the patient"}.</p>}
        <Lines names={["Patient: signature, date and time", "Guardian: name, relationship and signature", "Witness: name and signature", "Doctor: name and signature"]} />
      </Paper>
    );
  }
  const copy = await countCopy(actor, "theatre-note", note!.id, { patientId: b.patientId, branchId: b.branchId });
  return (
    <Paper letterhead={await letterheadOf(b.branchId, "theatre-note")} title="Theatre note" copy={copy} mark={note!.number > 1 ? "Corrected" : undefined} back={back}>
      <Facts rows={[...who, ["Theatre", b.theatre.name], ["In theatre", b.startedAt && `${dateTimeIn(b.startedAt, zone)}${b.finishedAt ? ` to ${dateTimeIn(b.finishedAt, zone)}` : ""}`], ["Diagnosis before surgery", b.diagnosis], ["Anaesthesia", ANAESTHESIA_LABEL[papers.sheet?.type ?? b.anaesthesia]], ["Team", team]]} />
      <hr className="border-black" />
      <Facts rows={noteFacts(note!.content as Record<string, unknown>)} />
      <p>Signed by {note!.signedBy?.name}, {dateTimeIn(note!.signedAt!, zone)}{note!.number > 1 && `. Corrected: ${note!.reason}`}</p>
    </Paper>
  );
}
