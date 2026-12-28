import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { CheckField, ChooseForm, param } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Choose, More, row, Section } from "@/components/shared/sections";
import { Badge } from "@/components/ui/badge";
import { requireActor } from "@/modules/access/current";
import { holdsAt } from "@/modules/access/input";
import { branchesWith, permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { openDepartments } from "@/modules/organization/service";
import { addStaff, saveShift } from "@/modules/staff/actions";
import { PersonFields, STAFF_ROLES, StaffNav } from "@/modules/staff/components/parts";
import { EMPLOYMENT_LABEL, shiftTimes } from "@/modules/staff/policy";
import { listStaff, shiftsOf } from "@/modules/staff/service";
import { clock } from "@/modules/appointments/policy";

export const metadata: Metadata = { title: "Staff" };

export default async function StaffPage({ searchParams }: PageProps<"/operations/staff">) {
  await requireUser();
  const actor = await requireActor();
  const branch = permits(actor, "staff", "read") ? await shownBranch(await branchesWith(actor, "staff", "read")) : null;
  if (!branch) return <AccessDenied title="Staff" needs={STAFF_ROLES} />;
  const raw = await searchParams, q = param(raw, "q"), department = param(raw, "department"), left = param(raw, "left") === "on";
  const [people, departments, shifts] = await Promise.all([listStaff(actor, branch.id, { q, department, left }), openDepartments([branch.id]), shiftsOf(branch.id)]);
  const mayAdd = holdsAt(actor, "staff", "create", branch), whole = actor.grants.some((g) => g.resource === "staff" && g.action === "update" && !g.departmentId);
  return (
    <>
      <PageHeader title="Staff" description={`People who work at ${branch.name}`}><StaffNav actor={actor} /></PageHeader>
      <ChooseForm submit="Find">
        <TextField label="Name, number or designation" name="q" defaultValue={q} key={q} /><SelectField label="Department" name="department" defaultValue={department} key={department}><Choose first="All" rows={departments} /></SelectField>
        <CheckField label="People who left" name="left" defaultChecked={left} />
      </ChooseForm>
      <Section title={`${left ? "Left" : "Working here"} (${people.length}${people.length === 300 ? ", the first shown" : ""})`}>
        <ul className="divide-y" aria-label="Staff">
          {people.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <Link className="font-medium underline" href={`/operations/staff/${p.id}`}>{p.name}</Link><span className="text-muted-foreground">{[p.number, p.designation, p.department?.name, EMPLOYMENT_LABEL[p.employment].toLowerCase()].filter(Boolean).join(" · ")}</span>
              {p.licence && <Badge variant={p.licence === "expired" ? "destructive" : "outline"}>{p.licence === "expired" ? "Registration expired" : "Registration ends soon"}</Badge>}
            </li>
          ))}
          {!people.length && <li className="py-2 text-muted-foreground">Nobody found.</li>}
        </ul>
      </Section>
      {mayAdd && <Section title="Add a person" note="With or without a login. With the Employee ID of their login they see their own shifts and ask for leave."><More label="Open the form"><ActionForm action={addStaff} hidden={{ branchId: branch.id }} submit="Add person" keep="until-saved" className={row}><PersonFields departments={departments} /></ActionForm></More></Section>}
      <Section title="Shifts" note={whole ? "Shifts already planned keep the times they were planned with." : undefined}>
        <ul className="divide-y" aria-label="Shifts">
          {shifts.map((s) => (
            <li key={s.id} className="py-2"><span className="font-medium">{s.code}</span> · {s.name} · {shiftTimes(s)} {!s.isActive && <Badge variant="outline">Switched off</Badge>}
              {whole && <More label={`Change ${s.code}`}><ActionForm keep key={s.version} action={saveShift} hidden={{ branchId: branch.id, id: s.id, version: s.version }} submit="Save shift" variant="outline" className={row}>
                <TextField label="Code" name="code" required maxLength={6} defaultValue={s.code} className="w-24" /><TextField label="Name" name="name" required maxLength={60} defaultValue={s.name} /><TextField label="Starts" name="start" type="time" required defaultValue={clock(s.startMinute)} className="w-32" /><TextField label="Hours" name="hours" type="number" step="0.5" min={0.5} max={24} required defaultValue={s.minutes / 60} className="w-24" /><CheckField label="In use" name="isActive" defaultChecked={s.isActive} /></ActionForm></More>}
            </li>
          ))}
          {!shifts.length && <li className="py-2 text-muted-foreground">No shift is set up yet.</li>}
        </ul>
        {whole && <ActionForm action={saveShift} hidden={{ branchId: branch.id, version: 0, isActive: "on" }} submit="Add shift" keep="until-saved" className={row}><TextField label="Code" name="code" required maxLength={6} placeholder="DAY" className="w-24" /><TextField label="Name" name="name" required maxLength={60} placeholder="Day shift" /><TextField label="Starts" name="start" type="time" required className="w-32" /><TextField label="Hours" name="hours" type="number" step="0.5" min={0.5} max={24} required defaultValue={8} className="w-24" /></ActionForm>}
      </Section>
    </>
  );
}
