import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { CheckField } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/patients/actions";

import { AppointmentsTab, BillsTab, NotesTab, PatientTabs, PrescriptionsTab, RequestsTab, VisitsTab } from "./care-tabs";
import { ALLERGY_STATUS, PatientHeader } from "./header";
import { ResultsTab } from "@/modules/results/components/results-tab";
import { ConsentCard } from "@/modules/patients/components/consent-card";
import { CoverageFields } from "@/modules/patients/components/coverage-fields";
import { DocumentsTab } from "@/modules/patients/components/documents-tab";
import { DemographicsFields } from "@/modules/patients/components/demographics-fields";
import { ageOn, CHILD_UNDER, IDENTIFIER_TYPES } from "@/modules/patients/policy";
import { coverageChoices, getPatient, mayChangeStatus, patientChanges, registrationChoices } from "@/modules/patients/service";

export const metadata: Metadata = { title: "Patient" };

const CONDITION_LABEL = { PAST: "Past illness", SURGICAL: "Operation", FAMILY: "Family", SOCIAL: "Social", MEDICINE: "Regular medicine" };
const when = (at: Date) => at.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

export default async function PatientPage({ params, searchParams }: PageProps<"/patients/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  // Decided from the role alone, before anything is looked up.
  if (!permits(actor, "patient", "read")) {
    return <AccessDenied title="Patient record" needs="Patient records need a role with patient access, such as Receptionist or Hospital Admin." />;
  }
  const patient = /^[0-9a-f-]{36}$/i.test(id) ? await getPatient(actor, id) : null;
  if (!patient) {
    // The same answer whether there is no such record or it is out of reach.
    return (
      <AccessDenied title="Patient record" needs="This record does not exist, or your role does not open it.">
        <Link className="underline" href="/patients">Back to search</Link>
      </AccessDenied>
    );
  }
  if (patient.mergedIntoId) redirect(`/patients/${patient.mergedIntoId}`);

  const { registered, tab, open, parameter } = await searchParams;
  const now = new Date();
  const summary = <PatientHeader actor={actor} patient={patient} />;
  if (tab === "appointments" || tab === "visits" || tab === "requests" || tab === "results" || tab === "papers" || tab === "prescriptions" || tab === "notes" || tab === "bills") {
    return (
      <>
        {summary}
        <PatientTabs id={id} current={tab} />
        {tab === "appointments" ? <AppointmentsTab actor={actor} patientId={id} />
          : tab === "visits" ? <VisitsTab actor={actor} patientId={id} />
            : tab === "results" ? <ResultsTab actor={actor} patientId={id} parameterId={typeof parameter === "string" ? parameter : undefined} />
              : tab === "papers" ? <DocumentsTab actor={actor} patientId={id} />
              : tab === "prescriptions" ? <PrescriptionsTab actor={actor} patientId={id} />
                : tab === "notes" ? <NotesTab actor={actor} patientId={id} />
                  : tab === "bills" ? <BillsTab actor={actor} patientId={id} />
                  : <RequestsTab actor={actor} patientId={id} />}
      </>
    );
  }
  const can = {
    edit: permits(actor, "patient", "update"),
    record: permits(actor, "clinical-history", "create"),
    verify: permits(actor, "clinical-history", "approve"),
    correct: permits(actor, "clinical-history", "update"),
    cover: permits(actor, "coverage", "create"),
    endCover: permits(actor, "coverage", "update"),
    merge: permits(actor, "patient-merge", "create"),
    decease: permits(actor, "encounter", "approve"),
    checkIn: permits(actor, "visit", "create"),
  };
  const hidden = { patientId: id };
  const minor = !patient.dateOfBirth || ageOn(patient.dateOfBirth, now) < CHILD_UNDER;
  const living = patient.status !== "DECEASED" && patient.status !== "INACTIVE";
  const [choices, payers, changes, administers] = await Promise.all([
    can.edit ? registrationChoices(actor, id) : null, can.cover && patient.coverage ? coverageChoices(actor, id) : null,
    can.edit && open === "changes" ? patientChanges(actor, id) : null, mayChangeStatus(actor, patient),
  ]);

  const review = (kind: "allergy" | "condition", entry: { id: string; verifiedById: string | null }) => (
    <span className="flex flex-wrap items-center gap-2">
      <Badge variant="outline">{entry.verifiedById ? "Verified" : "Unverified"}</Badge>
      {can.verify && !entry.verifiedById && (
        <ActionForm action={actions.reviewClinicalEntry} hidden={{ patientId: id, kind, entryId: entry.id, outcome: "verify" }} submit="Verify" variant="outline" />
      )}
      {can.correct && (
        <ActionForm action={actions.reviewClinicalEntry} hidden={{ patientId: id, kind, entryId: entry.id, outcome: "error" }} submit="Entered in error" variant="outline" />
      )}
    </span>
  );

  return (
    <>
      {summary}
      <PatientTabs id={id} current="overview" />
      {registered && <p role="status" className="text-sm font-medium">Registered. The Patient ID is {patient.uhid}.</p>}
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {can.checkIn && living && permits(actor, "billing", "create") && <Button size="sm" asChild><Link href={`/billing/counter?patient=${id}`}>Check in</Link></Button>}
        {can.checkIn && living && <Link className="underline" href={`/appointments/walk-in?patient=${id}`}>Walk-in without payment</Link>}
        {can.edit && patient.status !== "TEMPORARY" && (
          <>
            <Link className="underline" href={`/print/patients/${id}/card`}>Print ID card</Link>
            <Link className="underline" href={`/print/patients/${id}/acknowledgement`}>Print acknowledgement</Link>
          </>
        )}
        <Link className="underline" href="/patients">Back to search</Link>
      </div>
      {patient.status === "TEMPORARY" && <p className="text-sm font-medium">Temporary record: complete it once the patient is identified.</p>}
      {patient.emergency && <p className="text-sm font-medium">Opened with emergency access.</p>}

      <Card>
        <CardHeader><CardTitle>Details</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
            <div>Mobile: {patient.mobile ?? `none${patient.noMobileReason ? ` (${patient.noMobileReason})` : ""}`}</div>
            <div>Email: {patient.email ?? "—"}</div>
            <div>Address: {[patient.addressLine, patient.city, patient.mandal, patient.district, patient.state, patient.postalCode].filter(Boolean).join(", ") || "—"}</div>
            <div>Preferred language: {patient.preferredLanguage ?? "—"}</div>
            <div>How they came: {patient.origin ?? "—"}</div>
            <div>Identifiers: {patient.identifiers.map((i) => `${i.type.replace("_", " ")} ${i.value}`).join(", ") || "—"}</div>
          </dl>
          {choices && (
            <details>
              <summary className="cursor-pointer underline">{patient.status === "TEMPORARY" ? "Complete or correct details" : "Correct details"}</summary>
              <ActionForm key={patient.version} action={actions.updateDemographics} hidden={{ id, version: patient.version }} submit="Save changes" className="mt-3 flex flex-wrap items-end gap-3">
                {patient.status === "TEMPORARY" && (
                  <label className="flex basis-full items-center gap-2"><input type="checkbox" name="temporary" defaultChecked /> Still temporary</label>
                )}
                <DemographicsFields values={patient} choices={choices} />
                <TextField label="Guardian name" name="guardianName" maxLength={120} />
                <TextField label="Guardian relationship" name="guardianRelationship" maxLength={60} />
                <TextField label="Guardian phone" name="guardianPhone" maxLength={20} />
                <TextField label="Reason for the change" name="reason" required maxLength={300} />
              </ActionForm>
            </details>
          )}
          {can.edit && (
            <ActionForm action={actions.addIdentifier} hidden={hidden} submit="Add identifier" variant="outline">
              <SelectField label="Identifier kind" name="type">
                {IDENTIFIER_TYPES.map((t) => <option key={t} value={t}>{t.replace("_", " ")}</option>)}
              </SelectField>
              <TextField label="Identifier number" name="value" required maxLength={60} />
            </ActionForm>
          )}
          {can.edit && !changes && <Link className="w-fit underline" href={`/patients/${id}?open=changes`} scroll={false}>Change history</Link>}
          {changes && (
            <div>
              <p className="font-medium">Change history</p>
              <ul className="mt-2 divide-y" aria-label="Change history">
                {changes.map((c) => (
                  <li key={c.id} className="py-1">
                    {when(c.changedAt)} · {c.changedBy.name} · {c.changedFields.join(", ")}{c.reason && ` · ${c.reason}`}
                    <span className="block text-muted-foreground">
                      {Object.entries(c.previousValues as Record<string, unknown>).map(([k, v]) => `${k} was ${String(v ?? "empty")}`).join("; ")}
                    </span>
                  </li>
                ))}
                {!changes.length && <li className="py-1 text-muted-foreground">Nothing has been changed since registration.</li>}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      <ConsentCard patient={patient} canRecord={can.edit} minor={minor} />

      <Card>
        <CardHeader><CardTitle>Guardian and emergency contacts</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <ul className="divide-y" aria-label="Contacts">
            {patient.contacts.map((c) => (
              <li key={c.id} className="py-1">
                {c.name} · {c.relationship} · {c.phone ?? "no phone"}{c.isGuardian ? " · guardian" : ""}{c.isActive ? "" : " · switched off"}
                {can.edit && (
                  <details>
                    <summary className="w-fit cursor-pointer underline">Correct {c.name}</summary>
                    <ActionForm keep action={actions.updateContact} hidden={{ patientId: id, contactId: c.id, version: c.version }} submit="Save contact" variant="outline" className="my-2 flex flex-wrap items-end gap-2">
                      <TextField label="Name" name="name" required maxLength={120} defaultValue={c.name} />
                      <TextField label="Relationship" name="relationship" required maxLength={60} defaultValue={c.relationship} />
                      <TextField label="Phone" name="phone" maxLength={20} defaultValue={c.phone ?? ""} />
                      <CheckField label="Guardian" name="isGuardian" defaultChecked={c.isGuardian} />
                      <CheckField label="In use" name="isActive" defaultChecked={c.isActive} />
                    </ActionForm>
                  </details>
                )}
              </li>
            ))}
            {!patient.contacts.length && <li className="py-1 text-muted-foreground">None recorded.</li>}
          </ul>
          {can.edit && (
            <ActionForm action={actions.addContact} hidden={hidden} submit="Add contact">
              <TextField label="Contact name" name="name" required maxLength={120} />
              <TextField label="Contact relationship" name="relationship" required maxLength={60} />
              <TextField label="Contact phone" name="phone" maxLength={20} />
              <label className="flex items-center gap-1"><input type="checkbox" name="isGuardian" /> Guardian</label>
            </ActionForm>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Allergies and history: {ALLERGY_STATUS[patient.allergyStatus]}</CardTitle>
          {!patient.history && <CardDescription>Your role does not show the entries.</CardDescription>}
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          {patient.history && (
            <>
              <ul className="divide-y" aria-label="Allergies">
                {patient.history.allergies.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                    <span>{a.substance}{a.reaction ? `: ${a.reaction}` : ""}{a.severity ? ` (${a.severity.toLowerCase()})` : ""}</span>
                    {review("allergy", a)}
                  </li>
                ))}
              </ul>
              <ul className="divide-y" aria-label="Conditions">
                {patient.history.conditions.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                    <span>{CONDITION_LABEL[c.kind]}: {c.description}{c.sinceDate ? ` · since ${c.sinceDate.toISOString().slice(0, 10)}` : ""}</span>
                    {review("condition", c)}
                  </li>
                ))}
              </ul>
            </>
          )}
          {can.record && (
            <>
              <ActionForm action={actions.addAllergy} hidden={hidden} submit="Record allergy">
                <TextField label="Allergic to" name="substance" required maxLength={120} />
                <TextField label="Reaction" name="reaction" maxLength={200} />
                <SelectField label="Severity" name="severity">
                  <option value="">Not known</option>
                  <option value="MILD">mild</option>
                  <option value="MODERATE">moderate</option>
                  <option value="SEVERE">severe</option>
                </SelectField>
              </ActionForm>
              {patient.allergyStatus !== "RECORDED" && (
                <ActionForm action={actions.recordNoKnownAllergies} hidden={hidden} submit="No known allergies" variant="outline" />
              )}
              <ActionForm action={actions.addCondition} hidden={hidden} submit="Record condition">
                <TextField label="Condition or past history" name="description" required maxLength={300} />
                <SelectField label="Kind of history" name="kind" defaultValue="PAST">{Object.entries(CONDITION_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectField>
                <TextField label="Since" name="since" type="date" />
              </ActionForm>
            </>
          )}
        </CardContent>
      </Card>

      {patient.coverage && (
        <Card>
          <CardHeader><CardTitle>Insurance</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <ul className="divide-y" aria-label="Insurance policies">
              {patient.coverage.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                  <span>{c.payerName}{c.tpaName ? ` via ${c.tpaName}` : ""} · {c.policyNumber}{c.memberId ? ` · member ${c.memberId}` : ""} · {c.relationshipToHolder}{c.letterNumber ? ` · letter ${c.letterNumber}` : ""}{c.letterDate ? ` of ${c.letterDate.toISOString().slice(0, 10)}` : ""}{c.employeeNumber || c.employeeName ? ` · employee ${[c.employeeName, c.employeeNumber].filter(Boolean).join(", ")}` : ""}{c.validFrom ? ` · from ${c.validFrom.toISOString().slice(0, 10)}` : ""}{c.validTo ? ` · until ${c.validTo.toISOString().slice(0, 10)}` : ""}{c.isActive ? "" : " · ended"}</span>
                  {can.endCover && c.isActive && <ActionForm action={actions.endCoverage} hidden={{ patientId: id, coverageId: c.id }} submit="End policy" variant="outline" />}
                </li>
              ))}
              {!patient.coverage.length && <li className="py-1 text-muted-foreground">No policy recorded.</li>}
            </ul>
            {payers && (
              <ActionForm keep="until-saved" action={actions.addCoverage} hidden={hidden} submit="Add policy" className="flex flex-wrap items-end gap-3">
                <CoverageFields payers={payers} required />
              </ActionForm>
            )}
          </CardContent>
        </Card>
      )}

      {((can.decease && living) || administers) && (
        <Card>
          <CardHeader>
            <CardTitle>Record status: {patient.status.toLowerCase()}</CardTitle>
            {patient.deceasedAt && <CardDescription>Died {when(patient.deceasedAt)}.</CardDescription>}
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {can.decease && living && (
              <details>
                <summary className="w-fit cursor-pointer underline">Record a death</summary>
                <ActionForm keep action={actions.markDeceased} hidden={{ patientId: id, version: patient.version }} submit="Mark as deceased" variant="outline" className="mt-2 flex flex-wrap items-end gap-3">
                  <TextField label="Date of death" name="date" type="date" required /><TextField label="Time of death" name="time" type="time" required />
                  <TextField label="Note" name="reason" required maxLength={300} className="w-72 max-w-full" />
                </ActionForm>
              </details>
            )}
            {administers && (
              <ActionForm keep="until-saved" action={actions.setPatientActive} hidden={{ patientId: id, version: patient.version, active: String(!living) }} submit={living ? "Mark as inactive" : "Put back in use"} variant="outline">
                <TextField label={living ? "Why it should not be used" : "Why this was wrong"} name="reason" required maxLength={300} className="w-72 max-w-full" />
              </ActionForm>
            )}
          </CardContent>
        </Card>
      )}

      {can.merge && (
        <Card>
          <CardHeader>
            <CardTitle>Duplicate record?</CardTitle>
            <CardDescription>Ask to merge this record into the one to keep. A Hospital Admin decides.</CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm action={actions.requestMerge} hidden={{ sourceId: id }} submit="Request merge" variant="outline">
              <TextField label="Patient ID to keep" name="survivorUhid" required maxLength={20} />
              <TextField label="Why they are the same person" name="reason" required maxLength={500} />
            </ActionForm>
          </CardContent>
        </Card>
      )}
    </>
  );
}
