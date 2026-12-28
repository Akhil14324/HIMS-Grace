import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { ChooseForm, param, withParams } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Choose, Empty, row, Section } from "@/components/shared/sections";
import { requireActor } from "@/modules/access/current";
import { holdsAt } from "@/modules/access/input";
import { branchesWith, permits } from "@/modules/access/service";
import { addDays, isDate, localParts, WEEKDAYS, weekdayOf, weekStart } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { openDepartments } from "@/modules/organization/service";
import * as actions from "@/modules/staff/actions";
import { STAFF_ROLES, StaffNav } from "@/modules/staff/components/parts";
import { shiftTimes } from "@/modules/staff/policy";
import { roster, shiftsOf } from "@/modules/staff/service";

export const metadata: Metadata = { title: "Roster" };

export default async function RosterPage({ searchParams }: PageProps<"/operations/staff/roster">) {
  await requireUser();
  const actor = await requireActor();
  const branch = permits(actor, "staff", "read") ? await shownBranch(await branchesWith(actor, "staff", "read")) : null;
  if (!branch) return <AccessDenied title="Roster" needs={STAFF_ROLES} />;
  const raw = await searchParams, today = localParts(new Date(), branch.timezone).date, asked = param(raw, "from"), department = param(raw, "department");
  const from = weekStart(isDate(asked) ? asked : today);
  const [{ days, people }, departments, shifts] = await Promise.all([roster(actor, branch.id, from, department), openDepartments([branch.id]), shiftsOf(branch.id)]);
  const edit = holdsAt(actor, "staff", "update", branch), use = shifts.filter((s) => s.isActive), go = (start: string) => withParams("/operations/staff/roster", { from: start, department });
  return (
    <>
      <PageHeader title="Roster" description={`${from} to ${days[6]}, ${branch.name}`}><StaffNav actor={actor} /></PageHeader>
      <div className="flex flex-wrap items-end gap-4">
        <ChooseForm><TextField label="Week of" name="from" type="date" defaultValue={from} key={from} className="w-40" /><SelectField label="Department" name="department" defaultValue={department} key={department}><Choose first="All" rows={departments} /></SelectField></ChooseForm>
        <nav aria-label="Weeks" className="flex gap-4 pb-1 text-sm"><Link className="underline" href={go(addDays(from, -7))}>Week before</Link><Link className="underline" href={go(today)}>This week</Link><Link className="underline" href={go(addDays(from, 7))}>Next week</Link></nav>
      </div>
      <Section title="Plan" note={use.map((s) => `${s.code}: ${shiftTimes(s)}`).join(" · ") || "Set up the shifts under People first."}>
        {people.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[52rem] text-left" aria-label="Roster">
              <thead><tr className="border-b"><th scope="col" className="py-1 font-medium">Person</th>{days.map((d) => <th key={d} scope="col" className={`py-1 font-medium ${d === today ? "text-primary" : ""}`}>{WEEKDAYS[weekdayOf(d)].slice(0, 3)} {Number(d.slice(8))}</th>)}</tr></thead>
              <tbody>{people.map((p) => (
                <tr key={p.id} className="border-b align-top last:border-0">
                  <th scope="row" className="py-1.5 pr-3 font-normal"><Link className="underline" href={`/operations/staff/${p.id}`}>{p.name}</Link><span className="block text-xs text-muted-foreground">{p.designation}</span></th>
                  {p.cells.map((c) => <td key={c.day} className="py-1.5 pr-2">{c.leave && <span className="text-xs font-medium">{c.leave}</span>}{c.shifts.map((s) => edit && c.day >= today
                    ? <details key={s.id}><summary className="cursor-pointer font-medium">{s.shift.code}</summary><ActionForm action={actions.removeShift} hidden={{ id: s.id }} submit="Take off" variant="outline" /></details> : <span key={s.id} className="block font-medium">{s.shift.code}</span>)}{!c.leave && !c.shifts.length && <span className="text-muted-foreground">–</span>}</td>)}
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <Empty>Nobody is in this list yet. Add people first.</Empty>}
      </Section>
      {edit && !!people.length && !!use.length && (
        <Section title="Plan shifts" note="Nothing is saved when one of the days does not fit: leave, too little rest, or too many days in a row.">
          <ActionForm action={actions.assignShifts} hidden={{ branchId: branch.id }} submit="Plan" keep="until-saved" className="flex flex-col items-start gap-3">
            <fieldset className="flex max-h-60 w-full max-w-xl flex-col divide-y overflow-y-auto rounded-md border"><legend className="mb-1 font-medium">Who</legend>{people.map((p) => <label key={p.id} className="flex items-center gap-2 px-3 py-1.5"><input type="checkbox" name="staffId" value={p.id} /> {p.name}<span className="text-muted-foreground">{p.designation}</span></label>)}</fieldset>
            <div className={row}><SelectField label="Shift" name="shiftId" required defaultValue=""><option value="" disabled>Choose…</option>{use.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}, {shiftTimes(s)}</option>)}</SelectField><TextField label="From" name="from" type="date" min={today} required defaultValue={from > today ? from : today} className="w-40" /><TextField label="To" name="to" type="date" min={today} className="w-40" /></div>
          </ActionForm>
        </Section>
      )}
    </>
  );
}
