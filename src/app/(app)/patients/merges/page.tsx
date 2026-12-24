import type { Metadata } from "next";
import Link from "next/link";


import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/patients/actions";
import { listMerges } from "@/modules/patients/merge";

export const metadata: Metadata = { title: "Merge requests" };

type Merge = Awaited<ReturnType<typeof listMerges>>[number];

/** The two records side by side; rows that differ are marked. */
function Compare({ source, survivor }: Pick<Merge, "source" | "survivor">) {
  const rows: [string, (p: Merge["source"]) => string][] = [
    ["Patient ID", (p) => p.uhid],
    ["Name", (p) => `${p.givenName} ${p.familyName ?? ""}`.trim()],
    ["Sex", (p) => p.sex.toLowerCase()],
    ["Date of birth", (p) => p.dateOfBirth?.toISOString().slice(0, 10) ?? "—"],
    ["Mobile", (p) => p.mobile ?? "—"],
    ["Address", (p) => p.addressLine ?? "—"],
    ["Registered at", (p) => p.registeredBranch.name],
  ];
  return (
    <table className="w-full text-left text-sm">
      <caption className="mb-1 text-left">
        Open: <Link className="underline" href={`/patients/${source.id}`}>{source.uhid}</Link>{" · "}
        <Link className="underline" href={`/patients/${survivor.id}`}>{survivor.uhid}</Link>
      </caption>
      <thead><tr><th /><th className="font-medium">Retire</th><th className="font-medium">Keep</th></tr></thead>
      <tbody>
        {rows.map(([label, read]) => (
          <tr key={label} className="border-t">
            <th className="py-1 pr-3 font-normal text-muted-foreground">{label}</th>
            <td>{read(source)}</td>
            <td>{read(survivor)}{label !== "Patient ID" && read(source) !== read(survivor) && <span className="text-destructive"> · differs</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default async function MergesPage() {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "patient-merge", "read")) {
    return (
      <AccessDenied title="Merge requests" needs="The merge queue needs the Hospital Admin role. A Receptionist asks for a merge from the patient's record." />
    );
  }
  const merges = await listMerges(actor);
  return (
    <>
      <PageHeader title="Merge requests" description="Check that both records are the same person. A merge can be reversed.">
        <Link className="text-sm underline" href="/patients">Back to search</Link>
      </PageHeader>
      {!merges.length && <p className="text-sm text-muted-foreground">Nothing is waiting and nothing has been merged.</p>}
      {merges.map((m) => (
        <Card key={m.id}>
          <CardHeader>
            <CardTitle>{m.status === "REQUESTED" ? "Waiting" : "Merged"}: {m.source.uhid} into {m.survivor.uhid}</CardTitle>
            <CardDescription>{m.reason} · asked by {m.requestedBy.name} ({m.requestedBy.employeeId})</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Compare source={m.source} survivor={m.survivor} />
            <div className="flex flex-wrap gap-2">
              {m.status === "REQUESTED" ? (
                <>
                  {m.requestedById !== actor.userId && <ActionForm action={actions.approveMerge} hidden={{ id: m.id }} submit="Approve merge" />}
                  <ActionForm action={actions.rejectMerge} hidden={{ id: m.id }} submit="Reject" variant="outline" />
                </>
              ) : (
                <ActionForm action={actions.reverseMerge} hidden={{ id: m.id }} submit="Reverse merge" variant="outline" />
              )}
            </div>
          </CardContent>
        </Card>
      ))}
    </>
  );
}
