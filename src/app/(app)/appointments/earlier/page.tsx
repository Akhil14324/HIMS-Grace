import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { bookingChoices } from "@/modules/appointments/availability";
import { AppointmentsNav } from "@/modules/appointments/components/nav";
import { dateTimeIn } from "@/modules/appointments/policy";
import { ENCOUNTER_LABEL } from "@/modules/care/policy";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import * as actions from "@/modules/queue/actions";
import { listEarlier } from "@/modules/queue/earlier";
import { QUEUE_LABEL, token } from "@/modules/queue/policy";

export const metadata: Metadata = { title: "Earlier days" };

type Patient = { id: string; name: string; uhid: string } | null;

const who = (p: Patient) => (p ? `${p.name} · ${p.uhid}` : "Patient not open to your role");

function Close({ kind, id, outcomes, label }: { kind: string; id: string; outcomes: [string, string][]; label: string }) {
  return (
    <ActionForm action={actions.closeFromEarlier} hidden={{ kind, id }} submit="Close" variant="outline">
      <select aria-label={`How to close ${label}`} name="outcome" className="h-8 rounded-md border border-input bg-background px-2 text-sm">
        {outcomes.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
      <input name="reason" required maxLength={300} aria-label={`Reason for closing ${label}`} placeholder="Reason" className="h-8 w-48 rounded-md border border-input bg-background px-2 text-sm" />
    </ActionForm>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode[] }) {
  if (!children.length) return null;
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent><ul aria-label={title} className="flex flex-col divide-y text-sm">{children}</ul></CardContent>
    </Card>
  );
}

const row = "flex flex-wrap items-center justify-between gap-2 py-2";

export default async function EarlierPage({ searchParams }: PageProps<"/appointments/earlier">) {
  await requireUser();
  const actor = await requireActor();
  if (!(permits(actor, "appointment", "update") || permits(actor, "queue", "update") || permits(actor, "encounter", "update"))) {
    return <AccessDenied title="Earlier days" needs="Closing unfinished work needs a role such as Receptionist, Doctor or Nurse." />;
  }
  const raw = await searchParams;
  const choices = await bookingChoices(actor);
  const branch = await shownBranch(choices.branches, typeof raw.branch === "string" ? raw.branch : "");
  const found = branch ? await listEarlier(actor, branch) : { appointments: [], places: [], encounters: [], visits: [] };
  const zone = branch?.timezone ?? "Asia/Kolkata";
  const day = (date: Date) => date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const none = !Object.values(found).some((list) => list.length);
  const mayRun = permits(actor, "encounter", "approve");

  return (
    <>
      <PageHeader title="Earlier days" description={branch ? `Unfinished before today at ${branch.hospital.name} · ${branch.name}` : "No branch"}>
        <AppointmentsNav actor={actor} />
      </PageHeader>
      {none && <p className="text-sm text-muted-foreground">Nothing from an earlier day is waiting for you.</p>}

      <Section title="Appointments that never arrived">
        {found.appointments.map((a) => (
          <li key={a.id} className={row}>
            <span>
              <Link className="underline" href={`/appointments/${a.id}`}>{a.number}</Link>
              {" · "}{dateTimeIn(a.scheduledStart, zone)} · {a.department.name} · {a.provider?.name ?? "Any doctor"} · {who(a.patient)}
            </span>
            <Close kind="appointment" id={a.id} label={a.number} outcomes={[["no-show", "No-show"], ["cancel", "Cancelled"]]} />
          </li>
        ))}
      </Section>

      <Section title="Queue places still open">
        {found.places.map((q) => (
          <li key={q.id} className={row}>
            <span>{token(q)} · {day(q.queueDate)} · {QUEUE_LABEL[q.status]} · {q.department.name} · {who(q.patient)}</span>
            <Close kind="place" id={q.id} label={`${token(q)} of ${day(q.queueDate)}`} outcomes={[["cancel", "Cancelled"]]} />
          </li>
        ))}
      </Section>

      <Section title="Encounters not finished">
        {found.encounters.map((e) => {
          const theirs = e.providerId && e.providerId !== actor.userId;
          return (
            <li key={e.id} className={row}>
              <span>
                <Link className="underline" href={`/opd/encounters/${e.id}`}>{e.encounterNumber}</Link>
                {" · "}{dateTimeIn(e.createdAt, zone)} · {ENCOUNTER_LABEL[e.status]} · {e.department.name} · {e.provider?.name ?? "Any doctor"} · {who(e.patient)}
              </span>
              {e.status === "PLANNED" ? (
                <Close kind="encounter" id={e.id} label={e.encounterNumber} outcomes={[["cancel", "Cancelled"]]} />
              ) : mayRun && !theirs ? (
                <Close kind="encounter" id={e.id} label={e.encounterNumber} outcomes={[["complete", "Completed"]]} />
              ) : (
                <span className="text-muted-foreground">
                  {theirs ? `${e.provider?.name} completes this, or a colleague takes it over from the encounter.` : "A doctor completes this."}
                </span>
              )}
            </li>
          );
        })}
      </Section>

      <Section title="Visits still open">
        {found.visits.map((v) => (
          <li key={v.id} className={row}>
            <span>
              <Link className="underline" href={`/opd/visits/${v.id}`}>{v.visitNumber}</Link>
              {" · "}{dateTimeIn(v.startedAt, zone)} · {v.department?.name ?? "—"} · {who(v.patient)}
            </span>
            <Close kind="visit" id={v.id} label={v.visitNumber} outcomes={[["end", "Ended"]]} />
          </li>
        ))}
      </Section>
    </>
  );
}
