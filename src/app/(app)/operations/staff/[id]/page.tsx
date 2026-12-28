import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Empty, More, row, Section } from "@/components/shared/sections";
import { Badge } from "@/components/ui/badge";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { timeIn } from "@/modules/appointments/policy";
import { dayText } from "@/modules/consultation/policy";
import { requireUser } from "@/modules/identity/service";
import { openDepartments } from "@/modules/organization/service";
import { orRefused } from "@/modules/results/refused";
import * as actions from "@/modules/staff/actions";
import { PersonFields, STAFF_ROLES, StaffNav } from "@/modules/staff/components/parts";
import { ATTENDANCE_LABEL, EMPLOYMENT_LABEL, LEAVE_LABEL } from "@/modules/staff/policy";
import { getStaff } from "@/modules/staff/service";

export const metadata: Metadata = { title: "Staff member" };
const on = (d: Date | null) => (d ? dayText(d.toISOString().slice(0, 10)) : "—");

export default async function StaffMemberPage({ params }: PageProps<"/operations/staff/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const p = permits(actor, "staff", "read") ? await orRefused(getStaff(actor, (await params).id)) : null;
  if (!p) return <AccessDenied title="Staff member" needs={STAFF_ROLES} />;
  const departments = await openDepartments([p.branch.id]), zone = p.branch.timezone;
  const facts: [string, string][] = [["Employment", EMPLOYMENT_LABEL[p.employment]], ["Phone", p.phone ?? "—"], ["Emergency contact", p.emergencyContact ?? "—"], ["Joined", on(p.joinedOn)], ["Left", on(p.leftOn)], ["Council registration", p.registrationNumber ? `${p.registrationNumber}, valid to ${on(p.registrationValidTo)}` : "—"], ["Login", p.user?.employeeId ?? "None linked"]];
  return (
    <>
      <PageHeader title={p.name} description={[p.number, p.designation, p.department?.name, p.branch.name].filter(Boolean).join(" · ")}><StaffNav actor={actor} /></PageHeader>
      <Section title="Details">
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">{facts.map(([l, v]) => <div key={l}><dt className="text-xs text-muted-foreground">{l}</dt><dd>{v}</dd></div>)}</dl>
        {p.mayUpdate && <More label="Change"><ActionForm keep key={p.version} action={actions.updateStaff} hidden={{ id: p.id, version: p.version }} submit="Save" className={row}><PersonFields of={p} departments={departments} /></ActionForm></More>}
      </Section>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Section title="Training">
          <ul className="divide-y" aria-label="Training">
            {p.staffTrainings.map((t) => <li key={t.id} className="flex flex-wrap items-center gap-2 py-2"><span className="font-medium">{t.title}</span><span className="text-muted-foreground">{on(t.heldOn)}{t.validTo && `, valid to ${on(t.validTo)}`}</span>{t.validTo && t.validTo < new Date() && <Badge variant="destructive">Due again</Badge>}{p.mayUpdate && <ActionForm action={actions.removeTraining} hidden={{ id: t.id }} submit="Remove" variant="outline" />}</li>)}
            {!p.staffTrainings.length && <li className="py-2 text-muted-foreground">None recorded.</li>}
          </ul>
          {p.mayUpdate && <ActionForm action={actions.addTraining} hidden={{ id: p.id }} submit="Add training" keep="until-saved" className={row}><TextField label="Training" name="title" required maxLength={150} placeholder="Fire safety" /><TextField label="Held on" name="heldOn" type="date" required className="w-40" /><TextField label="Valid to" name="validTo" type="date" className="w-40" /></ActionForm>}
        </Section>
        <Section title="Leave">
          {p.leaveRequests.length ? <ul className="divide-y">{p.leaveRequests.map((l) => <li key={l.id} className="py-2">{on(l.fromDay)} to {on(l.toDay)} · {l.type} <Badge variant="outline">{LEAVE_LABEL[l.status]}</Badge></li>)}</ul> : <Empty>None asked for.</Empty>}
        </Section>
        <Section title="Attendance, last days">
          {p.attendances.length ? <ul className="divide-y">{p.attendances.map((a) => <li key={a.id} className="py-1.5">{on(a.day)} · {ATTENDANCE_LABEL[a.status]}{a.inAt && ` · ${timeIn(a.inAt, zone)} to ${a.outAt ? timeIn(a.outAt, zone) : "not left yet"}`}{a.note && ` · ${a.note}`}</li>)}</ul> : <Empty>Nothing marked yet.</Empty>}
        </Section>
      </div>
    </>
  );
}
