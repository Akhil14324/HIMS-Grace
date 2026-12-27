import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

import { recordConsent } from "../actions";
import type { getPatient } from "../service";

type Patient = NonNullable<Awaited<ReturnType<typeof getPatient>>>;

const when = (date: Date) => date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

const label = (status: string, notice: boolean) =>
  ({ GIVEN: notice ? "Received" : "Granted", DECLINED: "Declined", WITHDRAWN: "Withdrawn", UNAVAILABLE: "Unavailable" })[status] ?? status;

export function ConsentCard({ patient, canRecord, minor }: { patient: Patient; canRecord: boolean; minor: boolean }) {
  const guardians = patient.contacts.filter((c) => c.isGuardian && c.isActive);
  const notices = new Set(patient.policies.filter((p) => p.isNotice).map((p) => p.purpose));
  const title = (purpose: string) => patient.policies.find((p) => p.purpose === purpose)?.title ?? purpose;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Consent and privacy notice</CardTitle>
        <CardDescription>Registering is not consent. Record each answer; nothing here delays care.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {!patient.policies.length && <p>No wording has been approved yet, so consent cannot be recorded.</p>}
        <ul className="divide-y" aria-label="Consent status">
          {patient.policies.map((policy) => {
            const last = patient.consents.find((c) => c.purpose === policy.purpose);
            return (
              <li key={policy.id} className="flex flex-col gap-2 py-2">
                <p>
                  <span className="font-medium">{policy.title}</span> (version {policy.version}):{" "}
                  {last ? `${label(last.status, policy.isNotice)} · ${when(last.recordedAt)}${last.noticeVersion !== policy.version ? ` · on version ${last.noticeVersion}` : ""}` : "Not recorded"}
                </p>
                <details>
                  <summary className="cursor-pointer text-muted-foreground">Wording</summary>
                  <p className="mt-1 whitespace-pre-wrap">{policy.statement}</p>
                </details>
                {canRecord && (
                  <ActionForm action={recordConsent} hidden={{ patientId: patient.id, purpose: policy.purpose }} submit="Record">
                    <SelectField label={`Answer: ${policy.title}`} name="status" defaultValue="">
                      <option value="">Choose</option>
                      {["GIVEN", "DECLINED", "WITHDRAWN", "UNAVAILABLE"].filter((s) => !(policy.isNotice && s === "WITHDRAWN")).map((s) => (
                        <option key={s} value={s}>{label(s, policy.isNotice)}</option>
                      ))}
                    </SelectField>
                    <SelectField label={`Answered by: ${policy.title}`} name="answeredBy" defaultValue="">
                      <option value="">Nobody (unavailable)</option>
                      {!minor && <option value="PATIENT">The patient</option>}
                      {guardians.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.relationship})</option>)}
                    </SelectField>
                    <TextField label={`Note: ${policy.title}`} name="note" maxLength={300} />
                  </ActionForm>
                )}
              </li>
            );
          })}
        </ul>
        {!!patient.consents.length && (
          <details>
            <summary className="cursor-pointer underline">Consent history ({patient.consents.length})</summary>
            <ul className="mt-2 divide-y" aria-label="Consent history">
              {patient.consents.map((c) => (
                <li key={c.id} className="py-1">
                  {when(c.recordedAt)} · {title(c.purpose)} v{c.noticeVersion} · {label(c.status, notices.has(c.purpose))}
                  {c.givenBy === "PATIENT" ? " · by the patient" : c.contact ? ` · by ${c.contact.name} (${c.contact.relationship})` : ""}
                  {c.note ? ` · ${c.note}` : ""} · recorded by {c.recordedBy.name} ({c.recordedBy.employeeId})
                </li>
              ))}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
