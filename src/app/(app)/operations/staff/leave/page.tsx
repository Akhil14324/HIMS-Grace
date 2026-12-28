import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Empty, row, Section } from "@/components/shared/sections";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { dayText } from "@/modules/consultation/policy";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { decideLeave } from "@/modules/staff/actions";
import { STAFF_ROLES, StaffNav } from "@/modules/staff/components/parts";
import { leaveToDecide } from "@/modules/staff/service";

export const metadata: Metadata = { title: "Leave" };
const on = (d: Date) => dayText(d.toISOString().slice(0, 10));

export default async function LeavePage() {
  await requireUser();
  const actor = await requireActor();
  const branch = permits(actor, "staff", "approve") ? await shownBranch(await branchesWith(actor, "staff", "approve")) : null;
  if (!branch) return <AccessDenied title="Leave" needs={STAFF_ROLES} />;
  const rows = await leaveToDecide(actor, branch.id);
  return (
    <>
      <PageHeader title="Leave" description="Asked for and waiting. Somebody else decides on your own."><StaffNav actor={actor} /></PageHeader>
      <Section title={`Waiting (${rows.length})`}>
        {rows.length ? <ul className="divide-y" aria-label="Leave to decide">{rows.map((l) => (
          <li key={l.id} className="flex flex-col gap-2 py-3">
            <p><span className="font-medium">{l.staff.name}</span>, {[l.staff.designation, l.staff.department?.name].filter(Boolean).join(", ")}: {l.type}, {on(l.fromDay)} to {on(l.toDay)}</p><p className="whitespace-pre-wrap">{l.reason}</p>
            {l.shifts > 0 && <p role="note" className="font-medium">{l.shifts} shift{l.shifts > 1 ? "s are" : " is"} planned in these days. Take them off the roster before approving.</p>}
            <ActionForm keep key={l.version} action={decideLeave} hidden={{ id: l.id, version: l.version }} submit="Save" className={row}><SelectField label="Decision" name="answer" required defaultValue=""><option value="" disabled>Choose…</option><option value="approve">Approve</option><option value="refuse">Refuse</option></SelectField><TextField label="Note (needed when refused)" name="note" maxLength={300} className="w-72 max-w-full" /></ActionForm>
          </li>))}</ul> : <Empty>Nothing is waiting.</Empty>}
      </Section>
    </>
  );
}
