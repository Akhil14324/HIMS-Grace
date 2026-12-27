import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { DayTable } from "@/modules/consultation/components/day-table";
import { callingDepartments, dayList } from "@/modules/consultation/day";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";
import { callNext } from "@/modules/queue/actions";
import { ReadyReports } from "@/modules/results/components/ready-reports";

export const metadata: Metadata = { title: "OPD" };

export default async function OpdPage({ searchParams }: PageProps<"/opd">) {
  await requireUser();
  const actor = await requireActor();
  const queueLink = permits(actor, "visit", "read") && <Link className="underline" href="/appointments/queue">Whole queue</Link>;
  if (!permits(actor, "encounter", "read")) {
    return (
      <>
        <AccessDenied title="OPD" needs="Consultations are open to clinical roles such as Doctor and Nurse." />
        <p className="text-sm">{queueLink}</p>
      </>
    );
  }
  const doctor = permits(actor, "encounter", "approve");
  const query = await searchParams;
  // A doctor starts with their own patients, a nurse with the department's.
  const mine = query.show ? query.show === "mine" : doctor;
  const done = query.done === "1";
  const branch = await shownBranch(await myBranches(actor));
  const [rows, departments] = branch ? await Promise.all([
    dayList(actor, { branchId: branch.id, timeZone: branch.timezone, mine, done }), callingDepartments(actor, branch.id),
  ]) : [[], []];
  const tab = (label: string, on: boolean, over: { show?: string; done?: string }) => (
    <Link href={`/opd?${new URLSearchParams({ show: mine ? "mine" : "all", done: done ? "1" : "0", ...over })}`} aria-current={on ? "page" : undefined} className={on ? "font-semibold" : "underline"}>{label}</Link>
  );
  return (
    <>
      {branch && <LiveRefresh topics={["queue", "result", "order"]} branch={branch.id} />}
      <PageHeader title="OPD" description={`Today's patients${branch ? ` at ${branch.name}` : ""}`}>
        <div className="flex flex-wrap gap-4 text-sm">{queueLink}{doctor && <Link className="underline" href="/clinical">Referrals and notes</Link>}</div>
      </PageHeader>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        {!done && departments.map((d) => (
          <ActionForm key={d.id} action={callNext} hidden={{ departmentId: d.id, providerId: doctor ? actor.userId : "" }} submit={departments.length > 1 ? `Call next: ${d.name}` : "Call next"} />
        ))}
        <nav aria-label="Whose patients" className="flex gap-3">{tab("My patients", mine, { show: "mine" })}{tab("My departments", !mine, { show: "all" })}</nav>
        <nav aria-label="Which patients" className="flex gap-3">{tab("Waiting", !done, { done: "0" })}{tab("Completed", done, { done: "1" })}</nav>
      </div>
      <DayTable rows={rows} zone={branch?.timezone ?? "Asia/Kolkata"} done={done} mayStart={doctor} mayCall={permits(actor, "queue", "update")} />
      {doctor && permits(actor, "result", "read") && <ReadyReports actor={actor} />}
    </>
  );
}
