import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { clock, dateTimeIn, localParts } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { saveMedicoLegalCase } from "@/modules/inpatient/actions";
import { getMedicoLegalCase } from "@/modules/inpatient/service";

export const metadata: Metadata = { title: "Medico-legal case" };

export default async function MedicoLegalPage({ params }: PageProps<"/emergency/cases/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  if (!permits(actor, "encounter", "read")) return <AccessDenied title="Medico-legal case" needs="Medico-legal forms are open to clinical roles such as Doctor and Nurse." />;
  const visit = await getMedicoLegalCase(actor, id);
  if (!visit) return <AccessDenied title="Medico-legal case" needs="This visit does not exist, or your role does not open it." />;
  const form = visit.medicoLegalCase;
  const zone = visit.branch.timezone;
  const told = form?.informedAt ? localParts(form.informedAt, zone) : null;
  const facts: [string, string][] = form ? [["Injuries", form.injuries], ["Brought by", form.broughtBy ?? "—"], ["Police station", form.policeStation ?? "—"], ["Police number", form.policeNumber ?? "—"], ["Police informed", form.informedAt ? dateTimeIn(form.informedAt, zone) : "Not yet"]] : [];
  return (
    <>
      <PageHeader title={form ? `Medico-legal case ${form.number}` : "Medico-legal case"} description={`${visit.patient ? `${visit.patient.name} · ${visit.patient.uhid}` : "Patient not open to your role"} · visit ${visit.visitNumber}`}>
        <div className="flex flex-wrap gap-4 text-sm">{form && <Link className="underline" href={`/print/admissions/${id}/medico-legal`}>Print</Link>}<Link className="underline" href="/emergency">Emergency</Link></div>
      </PageHeader>
      <Card>
        <CardHeader>
          <CardTitle>{form ? "The case" : "Not a medico-legal case so far"}</CardTitle>
          <CardDescription>{form ? `Opened by ${visit.writtenBy} on ${dateTimeIn(form.createdAt, zone)}${visit.changedBy ? `; last changed by ${visit.changedBy} on ${dateTimeIn(form.updatedAt, zone)}` : ""}.` : "Saving this form gives it a number and marks the visit as medico-legal. The mark cannot be taken off."}</CardDescription>
        </CardHeader>
        <CardContent className="text-sm">
          {visit.mayWrite ? (
            <ActionForm keep action={saveMedicoLegalCase} hidden={{ visitId: id, version: form?.version ?? 0 }} submit={form ? "Save changes" : "Open medico-legal case"} className="flex flex-wrap items-end gap-3">
              <label className="flex basis-full flex-col gap-1 font-medium">Injuries and what is said to have happened<Textarea name="injuries" required maxLength={4000} rows={5} defaultValue={form?.injuries ?? ""} /></label>
              <TextField label="Brought by" name="broughtBy" maxLength={120} defaultValue={form?.broughtBy ?? ""} />
              <TextField label="Police station" name="policeStation" maxLength={120} defaultValue={form?.policeStation ?? ""} />
              <TextField label="Police number" name="policeNumber" maxLength={60} defaultValue={form?.policeNumber ?? ""} />
              <TextField label="Police informed on" name="informedDate" type="date" defaultValue={told?.date ?? ""} className="w-40" />
              <TextField label="At" name="informedTime" type="time" defaultValue={told ? clock(told.minute) : ""} className="w-32" />
            </ActionForm>
          ) : form ? <dl className="grid gap-3 sm:grid-cols-2">{facts.map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="whitespace-pre-wrap">{value}</dd></div>)}</dl>
            : <p className="text-muted-foreground">A doctor of the treating department opens this form.</p>}
        </CardContent>
      </Card>
    </>
  );
}
