import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { ChooseForm, param } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Choose, Labels, row, Section } from "@/components/shared/sections";
import { Badge } from "@/components/ui/badge";
import { requireActor } from "@/modules/access/current";
import { holdsAt } from "@/modules/access/input";
import { branchesWith, permits } from "@/modules/access/service";
import { isDate, localParts, timeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { openDepartments } from "@/modules/organization/service";
import { markAttendance } from "@/modules/staff/actions";
import { STAFF_ROLES, StaffNav } from "@/modules/staff/components/parts";
import { ATTENDANCE_LABEL } from "@/modules/staff/policy";
import { attendanceOn } from "@/modules/staff/service";

export const metadata: Metadata = { title: "Attendance" };

export default async function AttendancePage({ searchParams }: PageProps<"/operations/staff/attendance">) {
  await requireUser();
  const actor = await requireActor();
  const branch = permits(actor, "staff", "read") ? await shownBranch(await branchesWith(actor, "staff", "read")) : null;
  if (!branch) return <AccessDenied title="Attendance" needs={STAFF_ROLES} />;
  const raw = await searchParams, today = localParts(new Date(), branch.timezone).date, asked = param(raw, "date"), department = param(raw, "department");
  const date = isDate(asked) && asked <= today ? asked : today, zone = branch.timezone;
  const [people, departments] = await Promise.all([attendanceOn(actor, branch.id, date, department), openDepartments([branch.id])]);
  const edit = holdsAt(actor, "staff", "update", branch), missing = people.filter((p) => p.rosterEntries.length && !p.attendances.length && !p.leaveRequests.length).length;
  return (
    <>
      <PageHeader title="Attendance" description={`${date}, ${branch.name}`}><StaffNav actor={actor} /></PageHeader>
      <ChooseForm><TextField label="Day" name="date" type="date" max={today} defaultValue={date} key={date} className="w-40" /><SelectField label="Department" name="department" defaultValue={department} key={department}><Choose first="All" rows={departments} /></SelectField></ChooseForm>
      <Section title={`People (${people.length})`} note={missing ? `${missing} planned and not marked yet.` : "Everyone who was planned is marked."}>
        <ul className="divide-y" aria-label="Attendance">
          {people.map((p) => { const a = p.attendances[0], leave = p.leaveRequests[0]; return (
            <li key={p.id} className="flex flex-col gap-1 py-2">
              <p className="flex flex-wrap items-center gap-x-3"><span className="font-medium">{p.name}</span><span className="text-muted-foreground">{[p.designation, p.department?.name].filter(Boolean).join(" · ")}</span>
                {p.rosterEntries.map((e, i) => <span key={i}>{e.shift.code}</span>)}{leave && <Badge variant="outline">{leave.type}</Badge>}
                {a ? <Badge variant={a.status === "ABSENT" ? "destructive" : "secondary"}>{ATTENDANCE_LABEL[a.status]}{a.inAt && ` ${timeIn(a.inAt, zone)} to ${a.outAt ? timeIn(a.outAt, zone) : "…"}`}</Badge> : p.rosterEntries.length > 0 && !leave && <Badge variant="outline">Not marked</Badge>}</p>
              {edit && <details><summary className="w-fit cursor-pointer text-muted-foreground underline">{a ? "Correct" : "Mark"} {p.name}</summary>
                <ActionForm keep key={a?.version ?? 0} action={markAttendance} hidden={{ staffId: p.id, date, version: a?.version ?? 0 }} submit="Save" variant="outline" className={`mt-2 ${row}`}>
                  <SelectField label="Was" name="status" defaultValue={a?.status ?? "PRESENT"}><Labels of={ATTENDANCE_LABEL} /></SelectField><TextField label="Came" name="in" type="time" defaultValue={a?.inAt ? timeIn(a.inAt, zone) : ""} className="w-32" /><TextField label="Left" name="out" type="time" defaultValue={a?.outAt ? timeIn(a.outAt, zone) : ""} className="w-32" /><TextField label="Note" name="note" maxLength={200} defaultValue={a?.note ?? ""} />
                </ActionForm></details>}
            </li>); })}
          {!people.length && <li className="py-2 text-muted-foreground">Nobody is in this list yet.</li>}
        </ul>
      </Section>
    </>
  );
}
