import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { CheckField } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { AreaField, Choose, Empty, Labels, Links, More, row, Section } from "@/components/shared/sections";
import { Badge } from "@/components/ui/badge";
import { requireActor } from "@/modules/access/current";
import { holdsAt } from "@/modules/access/input";
import { permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import * as actions from "@/modules/feedback/actions";
import { KIND_LABEL, STATUS_LABEL } from "@/modules/feedback/policy";
import { concerns, feedbackChoices, opensFeedback, ratingSummary } from "@/modules/feedback/service";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";

export const metadata: Metadata = { title: "Feedback" };

export default async function FeedbackPage({ searchParams }: PageProps<"/patients/feedback">) {
  await requireUser();
  const actor = await requireActor();
  const branch = await shownBranch(await myBranches(actor)), place = branch && { id: branch.id, hospitalId: branch.hospital.id };
  if (!branch || !place || !(await opensFeedback(actor, place))) return <AccessDenied title="Feedback" needs="Feedback is open to the front desk, nurses, Department Managers, the Quality Officer and the Hospital Admin, and to whoever was given a complaint." />;
  const closed = (await searchParams).closed === "1", adds = holdsAt(actor, "feedback", "create", place), handles = holdsAt(actor, "feedback", "update", place);
  const [rows, choices, ratings] = await Promise.all([concerns(actor, branch.id, { closed }), adds ? feedbackChoices(actor, branch.id) : null, handles ? ratingSummary(actor, branch.id) : null]);
  const late = rows.filter((r) => r.late).length;
  return (
    <>
      <PageHeader title="Feedback" description={`What patients and visitors say about ${branch.name}`}><Links label="Feedback" links={[permits(actor, "patient", "read") && ["/patients", "Patients"], closed ? ["/patients/feedback", "Open"] : ["/patients/feedback?closed=1", "Answered"]]} /></PageHeader>
      <Section title={`${closed ? "Answered" : "Open"} (${rows.length}${late ? `, ${late} late` : ""})`} note={handles ? undefined : "What you wrote down, and what was given to you."}>
        <ul className="divide-y" aria-label="Concerns">
          {rows.map((c) => (
            <li key={c.id} className="flex flex-col gap-1 py-2">
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><Link className="font-medium underline" href={`/patients/feedback/${c.id}`}>{c.number}</Link><span>{KIND_LABEL[c.kind]}: {c.category}</span><Badge variant="outline">{STATUS_LABEL[c.status]}</Badge>{c.urgent && <Badge variant="destructive">Urgent</Badge>}{c.late && <Badge variant="destructive">Late</Badge>}</p>
              <p className="line-clamp-2">{c.description}</p><p className="text-muted-foreground">{[c.department?.name, c.assignedTo ? `with ${c.assignedTo.name}` : "nobody has it yet", c.dueAt && `answer by ${dateTimeIn(c.dueAt, branch.timezone)}`].filter(Boolean).join(" · ")}</p>
            </li>
          ))}
          {!rows.length && <li className="py-2 text-muted-foreground">{closed ? "None yet." : "Nothing is open."}</li>}
        </ul>
      </Section>
      {choices && (
        <Section title="Write down what somebody said">
          <ActionForm action={actions.addConcern} hidden={{ branchId: branch.id, requestKey: randomUUID() }} submit="Save" keep="until-saved" className={row}>
            <SelectField label="Kind" name="kind"><Labels of={KIND_LABEL} /></SelectField><SelectField label="About" name="category" required defaultValue=""><option value="" disabled>Choose…</option>{choices.categories.map((c) => <option key={c}>{c}</option>)}</SelectField>
            <SelectField label="Department" name="departmentId" defaultValue=""><Choose first="Not known" rows={choices.departments} /></SelectField><SelectField label="How it came" name="channel">{choices.channels.map((c) => <option key={c}>{c}</option>)}</SelectField>
            <TextField label="Patient ID, if any" name="uhid" maxLength={40} /><TextField label="Name, if they give it" name="personName" maxLength={120} /><TextField label="Phone" name="phone" maxLength={20} className="w-40" /><CheckField label="Urgent" name="urgent" />
            <AreaField label="What was said" name="description" required maxLength={4000} />
          </ActionForm>
        </Section>
      )}
      {choices && (
        <Section title="Ratings" note="1 is very bad, 5 is very good. A question may be left out.">
          <More label="Enter a rating"><ActionForm action={actions.addRating} hidden={{ branchId: branch.id, requestKey: randomUUID() }} submit="Save rating" keep="until-saved" className="flex flex-col items-start gap-3">
            {choices.questions.map((q, i) => <fieldset key={q} className="flex flex-wrap items-center gap-x-4"><legend className="float-left mr-4 min-w-56 font-medium">{q}</legend><input type="hidden" name="question" value={q} />{[1, 2, 3, 4, 5].map((n) => <label key={n} className="flex items-center gap-1"><input type="radio" name={`score:${i}`} value={n} /> {n}</label>)}</fieldset>)}
            <div className={row}><SelectField label="Department" name="departmentId" defaultValue=""><Choose first="The whole hospital" rows={choices.departments} /></SelectField><SelectField label="How it came" name="channel">{choices.channels.map((c) => <option key={c}>{c}</option>)}</SelectField><TextField label="Patient ID, if any" name="uhid" maxLength={40} /></div>
            <AreaField label="In their own words" name="comment" rows={2} />
          </ActionForm></More>
          {ratings && (ratings.count ? <>
            <p className="font-medium">Last 90 days: {ratings.average} of 5, from {ratings.count} ratings</p>
            <ul className="divide-y" aria-label="Average by question">{ratings.questions.map((q) => <li key={q.question} className="flex justify-between gap-3 py-1"><span>{q.question}</span><span>{q.average} <span className="text-muted-foreground">({q.answers})</span></span></li>)}</ul>
            {!!ratings.comments.length && <More label="Comments"><ul className="divide-y">{ratings.comments.map((c) => <li key={c.id} className="py-1.5">{c.comment} <span className="text-muted-foreground">· {String(c.average)} of 5{c.department && ` · ${c.department.name}`}</span></li>)}</ul></More>}
          </> : <Empty>No ratings in the last 90 days.</Empty>)}
        </Section>
      )}
    </>
  );
}
