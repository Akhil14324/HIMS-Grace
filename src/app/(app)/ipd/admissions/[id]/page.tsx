import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { More } from "@/components/shared/sections";
import { Badge } from "@/components/ui/badge";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { rupees } from "@/modules/billing/money";
import { requireUser } from "@/modules/identity/service";
import { InpatientNav } from "@/modules/inpatient/components/nav";
import { TABS } from "@/modules/inpatient/components/tabs";
import { ADMISSION_LABEL, dayNumber } from "@/modules/inpatient/policy";
import { admissionBalance, getAdmission } from "@/modules/inpatient/service";
import { ageOn } from "@/modules/patients/policy";
import { getPatient } from "@/modules/patients/service";

import { InfectionForm } from "@/modules/quality/components/parts";
import { inIsolation } from "@/modules/quality/service";

export const metadata: Metadata = { title: "In-patient" };

export default async function AdmissionPage({ params, searchParams }: PageProps<"/ipd/admissions/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  if (!permits(actor, "admission", "read")) return <AccessDenied title="In-patient" needs="Admissions need a role such as Receptionist, Doctor, Nurse or Billing Executive." />;
  const admission = await getAdmission(actor, id);
  const patient = admission && await getPatient(actor, admission.patientId);
  if (!admission || !patient) return <AccessDenied title="In-patient" needs="This admission does not exist, or your role does not open it." />;
  const { tab } = await searchParams;
  const tabs = TABS.filter((t) => t.shown?.(actor) ?? true);
  const current = tabs.find((t) => t.key === tab) ?? tabs[0];
  const balance = current.key === "bill" ? null : await admissionBalance(actor, id);
  const [apart, mayReport] = [(await inIsolation([id])).has(id), admission.status === "ADMITTED" && permits(actor, "quality", "create") && permits(actor, "clinical-history", "read")];
  const allergies = patient.history?.allergies ?? [];
  const age = patient.dateOfBirth ? `${ageOn(patient.dateOfBirth, new Date())} years${patient.dobEstimated ? " (estimated)" : ""}` : "age unknown";
  const facts: [string, string][] = [
    ["Bed", admission.bed ? `${admission.bed.code}, ${admission.bed.location.name}` : "None"], ["Doctor", admission.mainDoctor.name],
    ["Day", String(dayNumber(admission.admittedAt, admission.dischargedAt ?? new Date()))], ["Payer", admission.payer?.name ?? "The patient"],
    ...(balance ? [[balance.patientOwes.lt(0) ? "Advance left" : "Patient owes", rupees(balance.patientOwes.abs())] as [string, string]] : []),
  ];
  return (
    <>
      <LiveRefresh topics={["bed", "ward", "order", "billing", "pharmacy"]} branch={admission.branchId} />
      <PageHeader title={`${patient.givenName} ${patient.familyName ?? ""}`.trim()} description={`${patient.uhid} · ${age} · ${patient.sex.toLowerCase()} · ${admission.number}`}>
        <InpatientNav actor={actor} />
      </PageHeader>
      <section aria-label="Summary" className="flex flex-col gap-3 rounded-lg border bg-card p-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{ADMISSION_LABEL[admission.status]}</Badge>
          {admission.status === "ADMITTED" && admission.dischargeDecidedAt && <Badge variant="outline">Discharge planned</Badge>}
          {apart && <Badge variant="destructive">Nurse apart from others</Badge>}
          {admission.visit.caseType === "MEDICO_LEGAL" && <Badge variant="destructive">Medico-legal</Badge>}
          {patient.history && (allergies.length ? <Badge variant="destructive">Allergies: {allergies.map((x) => x.substance).join(", ")}</Badge>
            : <Badge variant="outline">{patient.allergyStatus === "NONE_KNOWN" ? "No known allergies" : "Allergies not asked yet"}</Badge>)}
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-2">{facts.map(([label, value]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd></div>)}</dl>
        <div className="flex flex-wrap gap-4">
          <Link className="underline" href={`/patients/${patient.id}`}>Patient record</Link>
          <Link className="underline" href={`/print/admissions/${id}/form`}>Print admission form</Link>
          {permits(actor, "encounter", "read") && <Link className="underline" href={`/emergency/cases/${admission.visitId}`}>Medico-legal form</Link>}
        </div>
        {mayReport && <More label="Report an infection"><InfectionForm branchId={admission.branchId} admissionId={id} today={new Date().toISOString().slice(0, 10)} /></More>}
      </section>
      <nav aria-label="Sections" className="flex flex-wrap gap-x-4 gap-y-1 border-b pb-2 text-sm">
        {tabs.map((t) => <Link key={t.key} href={t.key ? `/ipd/admissions/${id}?tab=${t.key}` : `/ipd/admissions/${id}`} aria-current={t === current ? "page" : undefined} className={t === current ? "font-semibold" : "text-muted-foreground underline"}>{t.label}</Link>)}
      </nav>
      <current.Tab actor={actor} admission={admission} />
    </>
  );
}
