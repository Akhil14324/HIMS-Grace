import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { auditDenied, permits } from "@/modules/access/service";
import { EndForm, InvokeForm, ReviewForm } from "@/modules/emergency-access/components/forms";
import { listForReview, listMyEmergencyAccess } from "@/modules/emergency-access/service";
import { requireUser } from "@/modules/identity/service";
import { getPatient } from "@/modules/patients/service";

export const metadata: Metadata = { title: "Emergency access" };

const when = (date: Date) =>
  date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
const fullName = (p: { givenName: string; familyName: string | null }) => `${p.givenName} ${p.familyName ?? ""}`.trim();

export default async function EmergencyAccessPage() {
  await requireUser();
  const actor = await requireActor();
  const canInvoke = permits(actor, "emergency-access", "create");
  const canReview = permits(actor, "emergency-access", "approve");
  if (!canInvoke && !canReview) {
    await auditDenied(actor, "emergency-access", "read");
    notFound();
  }

  const mine = canInvoke ? await listMyEmergencyAccess(actor) : [];
  const records = await Promise.all(mine.map(async (grant) => ({ grant, patient: await getPatient(actor, grant.patientId) })));
  const pending = canReview ? await listForReview(actor) : [];

  return (
    <>
      <PageHeader title="Emergency access" description="Read-only access to one patient for 4 hours. Every use is recorded and reviewed." />
      {canInvoke && (
        <Card>
          <CardHeader>
            <CardTitle>Open a record in an emergency</CardTitle>
            <CardDescription>Only for a patient you need now and cannot otherwise see.</CardDescription>
          </CardHeader>
          <CardContent><InvokeForm /></CardContent>
        </Card>
      )}
      {records.map(({ grant, patient }) => patient && (
        <Card key={grant.id} data-testid="emergency-record">
          <CardHeader>
            <CardTitle>{fullName(patient)} · {patient.uhid}</CardTitle>
            <CardDescription>Open until {when(grant.expiresAt)}. Reason: {grant.reason}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <p>Sex: {patient.sex.toLowerCase()} · Born: {patient.dateOfBirth?.getUTCFullYear() ?? "unknown"}</p>
            {patient.history && (
              <p>
                Allergies: {patient.history.allergies.map((a) => a.substance).join(", ")
                  || (patient.allergyStatus === "NONE_KNOWN" ? "none known" : "not recorded — ask the patient")}
              </p>
            )}
            {patient.history && patient.history.conditions.length > 0 && (
              <p>Conditions: {patient.history.conditions.map((c) => c.description).join(", ")}</p>
            )}
            <EndForm id={grant.id} />
          </CardContent>
        </Card>
      ))}
      {canReview && (
        <Card>
          <CardHeader>
            <CardTitle>Waiting for review</CardTitle>
            <CardDescription>{pending.length ? `${pending.length} to review, oldest first.` : "Nothing to review."}</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {pending.map((entry) => (
                <li key={entry.id} className="flex flex-col gap-2 py-3 text-sm">
                  <p className="font-medium">
                    {entry.user.name} ({entry.user.employeeId}) opened {fullName(entry.patient)} · {entry.patient.uhid}
                  </p>
                  <p className="text-muted-foreground">{when(entry.startedAt)}. Reason: {entry.reason}</p>
                  <ReviewForm id={entry.id} />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </>
  );
}
