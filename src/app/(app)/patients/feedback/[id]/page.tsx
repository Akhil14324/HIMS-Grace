import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { AreaField, Choose, Links, row, Section } from "@/components/shared/sections";
import { Badge } from "@/components/ui/badge";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { handleConcern } from "@/modules/feedback/actions";
import { EVENT_LABEL, KIND_LABEL, OPEN_STATES, STATUS_LABEL } from "@/modules/feedback/policy";
import { getConcern } from "@/modules/feedback/service";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Feedback" };

export default async function ConcernPage({ params }: PageProps<"/patients/feedback/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const c = await getConcern(actor, (await params).id);
  if (!c) return <AccessDenied title="Feedback" needs="This does not exist, or it was not given to you." />;
  const zone = c.branch.timezone, open = OPEN_STATES.includes(c.status), hidden = { id: c.id, version: c.version };
  return (
    <>
      <PageHeader title={`${KIND_LABEL[c.kind]}: ${c.category}`} description={[c.number, c.department?.name, c.channel].filter(Boolean).join(" · ")}><Links label="Feedback" links={[["/patients/feedback", "All feedback"]]} /></PageHeader>
      <Section title="What was said">
        <p className="flex flex-wrap items-center gap-2"><Badge variant="outline">{STATUS_LABEL[c.status]}</Badge>{c.urgent && <Badge variant="destructive">Urgent</Badge>}{c.late && <Badge variant="destructive">Late</Badge>}{c.dueAt && open && <span>Answer by {dateTimeIn(c.dueAt, zone)}</span>}</p>
        <p className="whitespace-pre-wrap">{c.description}</p>
        <p className="text-muted-foreground">{[c.personName, c.phone, c.patient && `${c.patient.name} (${c.patient.uhid})`].filter(Boolean).join(" · ") || "No name given"}{c.patientId && permits(actor, "patient", "read") && <> · <Link className="underline" href={`/patients/${c.patientId}`}>Patient record</Link></>}</p>
        {c.resolution && <p className="whitespace-pre-wrap font-medium">Answer: {c.resolution}</p>}
      </Section>
      {c.mayHandle && open && (
        <Section title="Look into it">
          <ActionForm key={`a${c.version}`} action={handleConcern} hidden={{ ...hidden, step: "assign" }} submit="Give to them" variant="outline" keep className={row}><SelectField label="Who looks into it" name="userId" required defaultValue={c.assignedTo?.id ?? ""}><Choose rows={c.people} /></SelectField><TextField label="Message to them" name="text" maxLength={500} className="w-72 max-w-full" /></ActionForm>
          <ActionForm key={`n${c.version}`} action={handleConcern} hidden={{ ...hidden, step: "note" }} submit="Add note" variant="outline" keep className={row}><AreaField label="Note" name="text" required rows={2} /></ActionForm>
          <ActionForm key={`r${c.version}`} action={handleConcern} hidden={{ ...hidden, step: "resolve" }} submit="Answered" keep className={row}><AreaField label="What was found, and what the person was told" name="text" required /></ActionForm>
        </Section>
      )}
      {c.mayHandle && !open && (
        <Section title="After the answer">
          <ActionForm key={`o${c.version}`} action={handleConcern} hidden={{ ...hidden, step: "reopen" }} submit="Open again" variant="outline" keep className={row}><TextField label="Why" name="text" required maxLength={500} placeholder="The person is not satisfied" className="w-72 max-w-full" /></ActionForm>
          {c.status === "RESOLVED" && <ActionForm key={`c${c.version}`} action={handleConcern} hidden={{ ...hidden, step: "close" }} submit="Close for good" />}
        </Section>
      )}
      <Section title="History"><ol className="divide-y" aria-label="History">{c.events.map((e) => <li key={e.id} className="py-1.5"><span className="font-medium">{EVENT_LABEL[e.type] ?? e.type}</span>{e.note && `: ${e.note}`} <span className="text-muted-foreground">· {e.by}, {dateTimeIn(e.createdAt, zone)}</span></li>)}</ol></Section>
    </>
  );
}
