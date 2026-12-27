import type { Metadata } from "next";
import Link from "next/link";
import { randomUUID } from "node:crypto";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied as Refused, branchesWith, permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import * as actions from "@/modules/inpatient/actions";
import { AdmitForm } from "@/modules/inpatient/components/admit-form";
import { InpatientNav } from "@/modules/inpatient/components/nav";
import { daysLabel } from "@/modules/inpatient/policy";
import { admissionChoices, listAdvice } from "@/modules/inpatient/service";
import { shownBranch } from "@/modules/organization/current";
import { PatientPicker } from "@/modules/patients/components/patient-picker";
import { patientLabels } from "@/modules/patients/service";
import { PRIORITY_LABEL } from "@/modules/queue/policy";

export const metadata: Metadata = { title: "Admit a patient" };

export default async function AdmitPage({ searchParams }: PageProps<"/ipd/admit">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "admission", "create")) return <AccessDenied title="Admit a patient" needs="Admitting needs the Receptionist or Doctor role." />;
  const branch = await shownBranch(await branchesWith(actor, "admission", "create"));
  if (!branch) return <AccessDenied title="Admit a patient" needs="Your role opens no branch." />;
  const raw = await searchParams;
  const q = (name: string) => (typeof raw[name] === "string" ? (raw[name] as string) : "");
  const bed = q("bed");
  const id = /^[0-9a-f-]{36}$/i.test(q("patient")) ? q("patient") : "";
  const patient = id ? (await patientLabels(actor, [id])).get(id) : undefined;

  if (!patient) {
    const advised = await listAdvice(actor, branch.id);
    return (
      <>
        <LiveRefresh topics={["bed"]} branch={branch.id} />
        <PageHeader title="Admit a patient" description={branch.name}><InpatientNav actor={actor} /></PageHeader>
        {q("patient") && <p role="alert" className="text-sm text-destructive">Your role does not open that patient.</p>}
        <Card>
          <CardHeader><CardTitle>Advised to be admitted</CardTitle></CardHeader>
          <CardContent className="text-sm">
            <ul aria-label="Advised to be admitted" className="divide-y">
              {advised.map((r) => (
                <li key={r.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3">
                  <div className="min-w-0 flex-1 basis-72">
                    <p className="flex flex-wrap items-center gap-2 font-medium">{r.patient ? `${r.patient.name} · ${r.patient.uhid}` : "Patient not open to your role"}<Badge variant={r.priority === "ROUTINE" ? "outline" : "destructive"}>{PRIORITY_LABEL[r.priority]}</Badge></p>
                    <p>{r.reason}</p>
                    <p className="text-muted-foreground">{r.department.name}, {r.doctor.name} · expected stay {daysLabel(r.expectedDays)}{r.bedType ? ` · ${r.bedType.name}` : ""} · advised {dateTimeIn(r.createdAt, branch.timezone)}</p>
                    <details className="mt-1">
                      <summary className="cursor-pointer text-muted-foreground">Will not be admitted</summary>
                      <ActionForm action={actions.cancelAdvice} hidden={{ id: r.id, version: r.version }} submit="Cancel advice" variant="outline" className="mt-2 flex flex-wrap items-end gap-2"><TextField label="Reason" name="reason" required maxLength={300} /></ActionForm>
                    </details>
                  </div>
                  {r.patient && <Link aria-label={`Admit ${r.patient.name}`} className="inline-flex h-8 items-center rounded-md bg-primary px-3 font-medium text-primary-foreground" href={`/ipd/admit?${new URLSearchParams({ patient: r.patient.id, ...(bed ? { bed } : {}) })}`}>Admit</Link>}
                </li>
              ))}
              {!advised.length && <li className="py-2 text-muted-foreground">Nobody is waiting to be admitted.</li>}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Someone else</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <PatientPicker path="/ipd/admit" params={bed ? { bed } : {}} action="Admit" />
            {permits(actor, "patient", "create") && <p>Not registered yet? <Link className="underline" href="/patients/new">Register the patient</Link> first.</p>}
          </CardContent>
        </Card>
      </>
    );
  }

  let choices: Awaited<ReturnType<typeof admissionChoices>>;
  try {
    choices = await admissionChoices(actor, branch.id, patient.id);
  } catch (error) {
    if (error instanceof Refused) return <AccessDenied title="Admit a patient" needs="You may admit only patients who are in your care." />;
    if (!(error instanceof Invalid)) throw error;
    return <><PageHeader title="Admit a patient" description={`${patient.name} · ${patient.uhid}`}><InpatientNav actor={actor} /></PageHeader><p role="alert" className="text-sm">{error.message}</p></>;
  }
  const { request } = choices;
  return (
    <>
      <PageHeader title="Admit a patient" description={`${patient.name} · ${patient.uhid}`}><InpatientNav actor={actor} /></PageHeader>
      <Card>
        <CardContent className="flex flex-col gap-3 text-sm">
          {choices.admission ? <p>This patient is already admitted: <Link className="underline" href={`/ipd/admissions/${choices.admission.id}`}>{choices.admission.number}</Link></p> : (
            <>
              <p className="flex flex-wrap gap-x-4 gap-y-1">
                {request ? <span>Advised by {request.doctor.name}: {request.reason}{request.bedType ? ` · ${request.bedType.name}` : ""}</span> : <span className="text-muted-foreground">No doctor has advised this admission here. Enter what the doctor said.</span>}
                <Link className="underline" href="/ipd/admit">Choose another patient</Link>
              </p>
              <AdmitForm
                hidden={{ patientId: patient.id, requestKey: randomUUID() }} departments={choices.departments} doctors={choices.doctors} beds={choices.beds} contact={choices.contact}
                payers={choices.payers.map((p) => ({ id: p.id, name: p.name, letterRequired: p.letterRequired, allowedRate: p.allowedRate, bedType: p.bedType?.name ?? null }))}
                coverages={choices.coverages.map((c) => ({ id: c.id, payerId: c.payerId, label: `${c.payerName} · ${c.policyNumber}`, hasLetter: !!c.letterNumber }))}
                initial={{ kind: request?.priority === "EMERGENCY" ? "EMERGENCY" : "PLANNED", bedId: bed, departmentId: request?.departmentId ?? "", doctorId: request?.doctorId ?? "", diagnosis: request?.reason ?? "", expected: choices.expected, bedTypeId: request?.bedTypeId ?? "" }}
                today={choices.today} mayPay={choices.mayPay} counterOpen={choices.counterOpen} mayEstimate={choices.mayEstimate}
              />
            </>
          )}
        </CardContent>
      </Card>
    </>
  );
}
