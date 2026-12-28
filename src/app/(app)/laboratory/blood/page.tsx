import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { CheckField } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Empty, Labels, Links, More, row, Section } from "@/components/shared/sections";
import { Badge } from "@/components/ui/badge";
import { requireActor } from "@/modules/access/current";
import { branchesWith } from "@/modules/access/service";
import { dateTimeIn, localParts } from "@/modules/appointments/policy";
import * as actions from "@/modules/blood/actions";
import { COMPONENT_LABEL, GROUP_LABEL, REQUEST_LABEL } from "@/modules/blood/policy";
import { bloodRequests, bloodStock, keepsBlood, seesBlood } from "@/modules/blood/service";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";

export const metadata: Metadata = { title: "Blood" };

export default async function BloodPage({ searchParams }: PageProps<"/laboratory/blood">) {
  await requireUser();
  const actor = await requireActor();
  if (!seesBlood(actor)) return <AccessDenied title="Blood" needs="Blood is open to the laboratory, doctors, nurses and the Hospital Admin." />;
  const branch = await shownBranch(await branchesWith(actor, "blood", "read"));
  if (!branch) return <AccessDenied title="Blood" needs="No branch is open to you." />;
  const done = (await searchParams).done === "1", keeps = keepsBlood(actor, branch), zone = branch.timezone;
  const [stock, requests] = await Promise.all([bloodStock(actor, branch.id), bloodRequests(actor, branch.id, done)]);
  const { date } = localParts(new Date(), zone), free = stock.filter((u) => u.status === "AVAILABLE" && !u.expired);
  return (
    <>
      <PageHeader title="Blood" description={`Bags kept at ${branch.name}, and what is asked for`}><Links label="Laboratory" links={[["/laboratory", "Laboratory"], done ? ["/laboratory/blood", "Open requests"] : ["/laboratory/blood?done=1", "Closed requests"]]} /></PageHeader>
      <LiveRefresh topics={["blood"]} branch={branch.id} />
      <Section title={`${done ? "Closed" : "Open"} requests (${requests.length})`} note={keeps ? undefined : "Of patients in your care. A doctor asks for blood from the patient's visit or admission."}>
        <ul className="divide-y" aria-label="Blood requests">
          {requests.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <Link className="font-medium underline" href={`/laboratory/blood/requests/${r.id}`}>{r.patient ? `${r.patient.name} · ${r.patient.uhid}` : r.number}</Link>
              <span>{r.units} × {COMPONENT_LABEL[r.component].toLowerCase()}{r.patientGroup && `, ${GROUP_LABEL[r.patientGroup]}`}</span>
              {r.urgency !== "ROUTINE" && <Badge variant="destructive">{r.urgency === "URGENT" ? "Urgent" : "Emergency"}</Badge>}
              {done ? <Badge variant="outline">{REQUEST_LABEL[r.status]}</Badge> : <span>{r.bloodIssues.length} given out, {r.bloodUnits.length} kept ready</span>}
              <span className="ml-auto text-muted-foreground">{r.encounter.department.name} · {r.orderedBy.name} · {r.neededAt ? `needed ${dateTimeIn(r.neededAt, zone)}` : dateTimeIn(r.createdAt, zone)}</span>
            </li>
          ))}
          {!requests.length && <li className="py-2 text-muted-foreground">{done ? "None yet." : "Nobody is waiting for blood."}</li>}
        </ul>
      </Section>
      <Section title={`In stock (${free.length} free, ${stock.filter((u) => u.status === "RESERVED").length} kept for patients)`}>
        {stock.length ? (
          <table className="w-full text-left"><caption className="sr-only">Free bags by group and kind</caption>
            <thead><tr className="border-b">{["", ...Object.values(COMPONENT_LABEL)].map((l) => <th key={l} scope="col" className="py-1 font-medium">{l}</th>)}</tr></thead>
            <tbody>{Object.entries(GROUP_LABEL).map(([g, label]) => <tr key={g} className="border-b last:border-0"><th scope="row" className="py-1 font-medium">{label}</th>{Object.keys(COMPONENT_LABEL).map((c) => { const n = free.filter((u) => u.group === g && u.component === c).length; return <td key={c} className={n ? "font-medium" : "text-muted-foreground"}>{n}</td>; })}</tr>)}</tbody></table>
        ) : <Empty>No bag is in stock.</Empty>}
        {!!stock.length && (
          <More label="Every bag" open={stock.some((u) => u.expired || u.soon)}>
            <ul className="divide-y" aria-label="Bags">
              {stock.map((u) => (
                <li key={u.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="font-mono">{u.number}</span><span className="font-medium">{GROUP_LABEL[u.group]}</span><span>{COMPONENT_LABEL[u.component]}{u.volumeMl && `, ${u.volumeMl} ml`}</span>
                  {u.expired ? <Badge variant="destructive">Expired</Badge> : u.soon && <Badge variant="outline">Expires soon</Badge>}
                  {u.request && (keeps ? <Link className="underline" href={`/laboratory/blood/requests/${u.request.id}`}>kept for {u.request.number}</Link> : <span>kept for a patient</span>)}
                  <span className="ml-auto text-muted-foreground">{u.source} · good until {localParts(u.expiresAt, zone).date}</span>
                  {keeps && <details className="basis-full"><summary className="w-fit cursor-pointer text-muted-foreground underline">Discard</summary><ActionForm action={actions.discardUnit} hidden={{ id: u.id, version: u.version }} submit="Discard bag" variant="outline" className={`mt-2 ${row}`}><TextField label={`Why ${u.number} is discarded`} name="reason" required maxLength={300} defaultValue={u.expired ? "Expired" : ""} /></ActionForm></details>}
                </li>
              ))}
            </ul>
          </More>
        )}
      </Section>
      {keeps && (
        <Section title="A bag has arrived" note="Only from a licensed blood bank, tested for infections. Donors are not recorded here.">
          <ActionForm action={actions.receiveUnit} hidden={{ branchId: branch.id }} submit="Put into stock" keep="until-saved" className={row}>
            <TextField label="Bag number" name="number" required maxLength={60} /><TextField label="Blood bank it came from" name="source" required maxLength={120} className="w-64 max-w-full" />
            <SelectField label="Kind" name="component" required defaultValue=""><option value="" disabled>Choose…</option><Labels of={COMPONENT_LABEL} /></SelectField>
            <SelectField label="Blood group" name="group" required defaultValue=""><option value="" disabled>Choose…</option><Labels of={GROUP_LABEL} /></SelectField>
            <TextField label="Collected on" name="collectedOn" type="date" max={date} className="w-40" /><TextField label="Expires on" name="expiresOn" type="date" min={date} required className="w-40" />
            <TextField label="Volume in ml" name="volumeMl" type="number" min={1} max={1000} className="w-28" />
            <CheckField label="I have seen the certificate: tested for infections" name="tested" required />
          </ActionForm>
        </Section>
      )}
    </>
  );
}
