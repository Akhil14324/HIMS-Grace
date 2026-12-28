import { randomUUID } from "node:crypto";
import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { CheckField, ChooseForm, param } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { AreaField, Choose, More, row, Section } from "@/components/shared/sections";
import { Badge } from "@/components/ui/badge";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { localParts } from "@/modules/appointments/policy";
import { dayText } from "@/modules/consultation/policy";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { openDepartments } from "@/modules/organization/service";
import * as actions from "@/modules/quality/actions";
import { QUALITY_ROLES, QualityNav } from "@/modules/quality/components/parts";
import { ANSWER_LABEL } from "@/modules/quality/policy";
import { audits, auditTopics, keepsQuality } from "@/modules/quality/service";

export const metadata: Metadata = { title: "Audits" };
const on = (d: Date) => dayText(d.toISOString().slice(0, 10));

export default async function AuditsPage({ searchParams }: PageProps<"/operations/quality/audits">) {
  await requireUser();
  const actor = await requireActor();
  const branch = permits(actor, "quality", "read") ? await shownBranch(await branchesWith(actor, "quality", "read")) : null;
  if (!branch) return <AccessDenied title="Audits" needs={QUALITY_ROLES} />;
  const keeps = keepsQuality(actor, branch), today = localParts(new Date(), branch.timezone).date;
  const [done, topics, departments] = await Promise.all([audits(actor, branch.id), keeps ? auditTopics(actor, branch.id) : [], keeps ? openDepartments([branch.id]) : []]);
  const asked = param(await searchParams, "topic"), chosen = topics.find((t) => t.id === asked && t.isActive) ?? null;
  return (
    <>
      <PageHeader title="Audits" description="Checklists such as hand washing or medical waste, and what was done about the answers"><QualityNav keeps={keeps} /></PageHeader>
      {keeps && (
        <Section title="Do an audit">
          <ChooseForm submit="Open checklist"><SelectField label="Checklist" name="topic" defaultValue={chosen?.id ?? ""} key={chosen?.id}><Choose rows={topics.filter((t) => t.isActive).map((t) => ({ id: t.id, name: t.title }))} /></SelectField></ChooseForm>
          {chosen && (
            <ActionForm keep="until-saved" key={chosen.id} action={actions.recordAuditOf} hidden={{ branchId: branch.id, topicId: chosen.id, requestKey: randomUUID() }} submit="Save audit" className="flex flex-col items-start gap-3">
              <div className={row}><SelectField label="Department" name="departmentId" required defaultValue=""><Choose rows={departments} /></SelectField><TextField label="Done on" name="doneOn" type="date" max={today} required defaultValue={today} className="w-40" /></div>
              {chosen.questions.map((q, i) => <fieldset key={q} className="flex flex-wrap items-center gap-x-4"><legend className="float-left mr-4 min-w-60 font-medium">{q}</legend><input type="hidden" name="question" value={q} />{Object.entries(ANSWER_LABEL).map(([v, l]) => <label key={v} className="flex items-center gap-1"><input type="radio" name={`answer:${i}`} value={v} required /> {l}</label>)}</fieldset>)}
              <AreaField label="What was seen" name="finding" rows={2} /><AreaField label="What will be done (needed after a no)" name="action" rows={2} maxLength={1000} /><TextField label="To be done by" name="actionDueOn" type="date" className="w-40" />
            </ActionForm>
          )}
        </Section>
      )}
      <Section title={`Done (${done.length})`}>
        <ul className="divide-y" aria-label="Audits">
          {done.map((a) => (
            <li key={a.id} className="flex flex-col gap-1 py-3">
              <p className="flex flex-wrap items-center gap-2"><span className="font-medium">{a.topic.title}</span><span>{a.department.name}</span><Badge variant="secondary">{a.percent === null ? "Not applicable" : `${a.percent}%`}</Badge>{a.late && <Badge variant="destructive">Action is late</Badge>}<span className="text-muted-foreground">{a.number} · {on(a.doneOn)}</span></p>
              {a.finding && <p>{a.finding}</p>}{a.action && <p>To do{a.actionDueOn && ` by ${on(a.actionDueOn)}`}: {a.action}{a.actionNote && <span className="font-medium"> Done: {a.actionNote}</span>}</p>}
              <More label="Answers"><ul>{a.answers.map((x) => <li key={x.question}>{x.question}: {ANSWER_LABEL[x.answer]}</li>)}</ul></More>
              {a.mayFinish && <More label="The action is done"><ActionForm action={actions.finishAction} hidden={{ id: a.id, version: a.version }} submit="Save" variant="outline" className={row}><TextField label="What was done" name="note" required maxLength={1000} className="w-96 max-w-full" /></ActionForm></More>}
            </li>
          ))}
          {!done.length && <li className="py-2 text-muted-foreground">None yet.</li>}
        </ul>
      </Section>
      {keeps && (
        <Section title="Checklists" note="One question on each line. Audits already done keep the questions they were done with.">
          {topics.map((t) => <More key={t.id} label={`${t.title} (${t.questions.length} questions${t.isActive ? "" : ", switched off"})`}><ActionForm keep key={t.version} action={actions.saveTopic} hidden={{ branchId: branch.id, id: t.id, version: t.version }} submit="Save checklist" variant="outline" className={row}><TextField label="Title" name="title" required maxLength={120} defaultValue={t.title} /><CheckField label="In use" name="isActive" defaultChecked={t.isActive} /><AreaField label="Questions" name="questions" required rows={6} maxLength={8000} defaultValue={t.questions.join("\n")} /></ActionForm></More>)}
          <More label="New checklist" open={!topics.length}><ActionForm action={actions.saveTopic} hidden={{ branchId: branch.id, version: 0, isActive: "on" }} submit="Add checklist" keep="until-saved" className={row}><TextField label="Title" name="title" required maxLength={120} placeholder="Hand washing" /><AreaField label="Questions" name="questions" required rows={5} maxLength={8000} placeholder={"Soap and water are at hand\nHands are washed before touching a patient"} /></ActionForm></More>
        </Section>
      )}
    </>
  );
}
