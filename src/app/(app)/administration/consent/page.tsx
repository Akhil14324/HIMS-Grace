import type { Metadata } from "next";
import Link from "next/link";


import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/patients/actions";
import { canApprovePolicies, currentPolicies, listPolicies } from "@/modules/patients/consent";

export const metadata: Metadata = { title: "Consent wording" };

export default async function ConsentPage() {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "organisation", "create")) {
    return <AccessDenied title="Consent wording" needs="Consent wording needs the Super Admin or Hospital Admin role." />;
  }
  const [policies, current] = [await listPolicies(actor), await currentPolicies()];
  const inUse = new Set(current.map((p) => p.id));
  const approver = canApprovePolicies(actor);

  return (
    <>
      <PageHeader title="Consent wording" description="The Super Admin drafts; a Hospital Admin approves. One approval covers every hospital.">
        <Link className="text-sm underline" href="/administration">Administration</Link>
      </PageHeader>
      {policies.map((p) => (
        <Card key={p.id}>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              {p.title} · {p.version}
              <Badge variant="outline">{inUse.has(p.id) ? "In use" : p.approvedAt ? (p.isActive ? "Replaced" : "Stopped") : "Draft"}</Badge>
              {p.isNotice && <Badge variant="outline">Notice</Badge>}
            </CardTitle>
            <CardDescription>
              {p.purpose}{p.createdBy ? ` · drafted by ${p.createdBy.name}` : " · placeholder"}{p.approvedBy ? ` · approved by ${p.approvedBy.name}` : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <p className="whitespace-pre-wrap">{p.statement}</p>
            {approver && !p.approvedAt && p.createdById !== actor.userId && (
              <ActionForm action={actions.changePolicy} hidden={{ id: p.id, change: "approve" }} submit="Approve for use" />
            )}
            {approver && p.approvedAt && (inUse.has(p.id) || !p.isActive) && (
              <ActionForm action={actions.changePolicy} hidden={{ id: p.id, change: p.isActive ? "stop" : "resume" }} submit={p.isActive ? "Stop asking" : "Ask again"} variant="outline" />
            )}
          </CardContent>
        </Card>
      ))}
      <Card>
        <CardHeader>
          <CardTitle>Draft a version</CardTitle>
          <CardDescription>Use an existing code to replace its wording, or a new code for a new kind of consent.</CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm action={actions.draftPolicy} submit="Save draft">
            <TextField label="Code" name="purpose" required maxLength={40} />
            <TextField label="Version" name="version" required maxLength={30} />
            <TextField label="Title" name="title" required maxLength={120} />
            <label className="flex basis-full flex-col gap-1 text-sm font-medium">
              Wording
              <textarea name="statement" required maxLength={4000} rows={5} className="rounded-md border border-input bg-background p-2 font-normal" />
            </label>
            <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="isNotice" /> A notice to be received, not a consent</label>
          </ActionForm>
        </CardContent>
      </Card>
    </>
  );
}
