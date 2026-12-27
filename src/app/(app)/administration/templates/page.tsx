import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { Back, CheckField, ChooseForm, HospitalField, param } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { requireActor } from "@/modules/access/current";
import { hospitalsWith, permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { UploadField } from "@/modules/images/components/upload-field";
import { imageOf } from "@/modules/images/service";
import * as actions from "@/modules/settings/actions";
import { listPrintTemplates, listReportTemplates, TEMPLATE_PARTS, templateType, type TemplateType } from "@/modules/settings/templates";

export const metadata: Metadata = { title: "Templates" };

const Parts = ({ type, content }: { type: TemplateType; content?: Record<string, string> }) => Object.entries(TEMPLATE_PARTS[type].parts).map(([part, label]) => (
  <label key={part} className="flex w-full flex-col gap-1 text-sm font-medium">{label}<Textarea name={`part.${part}`} rows={2} maxLength={5000} defaultValue={content?.[part] ?? ""} className="font-normal" /></label>
));

export default async function TemplatesPage({ searchParams }: PageProps<"/administration/templates">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "setting", "update")) return <AccessDenied title="Report and print templates" needs="Templates are changed by a Hospital Admin or a Super Admin." />;
  const raw = await searchParams;
  const hospitals = await hospitalsWith(actor, "setting", "update");
  const hospital = hospitals.find((h) => h.id === param(raw, "hospital")) ?? hospitals[0];
  if (!hospital) return <AccessDenied title="Report and print templates" needs="No hospital you administer is switched on." />;
  const [reports, papers, logoId] = await Promise.all([listReportTemplates(actor, hospital.id), listPrintTemplates(actor, hospital.id), imageOf({ hospitalId: hospital.id })]);
  const newType = templateType(param(raw, "type")) ?? "RADIOLOGY_REPORT";
  return (
    <>
      <PageHeader title="Report and print templates" description="Reports already signed and papers already printed do not change."><Back /></PageHeader>
      {hospitals.length > 1 && <ChooseForm><HospitalField hospitals={hospitals} value={hospital.id} /></ChooseForm>}
      <Card>
        <CardHeader><CardTitle>Logo</CardTitle><CardDescription>Shown at the top of every printed paper of {hospital.name}.</CardDescription></CardHeader>
        <CardContent className="flex flex-wrap items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element -- served to this person only */}
          {logoId ? <img src={`/api/images/${logoId}`} alt={`Logo of ${hospital.name}`} className="h-16 max-w-60 object-contain" /> : <p className="text-sm text-muted-foreground">No logo yet.</p>}
          <ActionForm action={actions.setLogo} hidden={{ hospitalId: hospital.id }} submit={logoId ? "Replace logo" : "Add logo"} variant="outline"><UploadField label="Picture" hint="PNG or JPEG, up to 0.5 MB" /></ActionForm>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Printed papers</CardTitle>
          <CardDescription>The hospital, address, phone and GST number come from the branch. Add lines above the title or at the foot of the page.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y text-sm" aria-label="Printed papers">
            {papers.map(({ kind, label, versions: [now, ...earlier] }) => (
              <li key={kind} className="py-2">
                <details>
                  <summary className="cursor-pointer">{label} · {now ? `version ${now.version}, ${dateTimeIn(now.createdAt, hospital.timezone)}` : "no extra lines"}</summary>
                  <ActionForm keep action={actions.savePrintTemplate} hidden={{ hospitalId: hospital.id, kind }} submit="Save" variant="outline" className="my-2 flex max-w-2xl flex-col items-start gap-3">
                    <label className="flex w-full flex-col gap-1 font-medium">Lines above<Textarea name="header" rows={2} maxLength={1000} defaultValue={now?.header} className="font-normal" /></label>
                    <label className="flex w-full flex-col gap-1 font-medium">Lines below<Textarea name="footer" rows={2} maxLength={1000} defaultValue={now?.footer} className="font-normal" /></label>
                  </ActionForm>
                  {earlier.length > 0 && <ul className="text-muted-foreground" aria-label={`Earlier versions of ${label}`}>{earlier.map((v) => <li key={v.id}>Version {v.version}, {dateTimeIn(v.createdAt, hospital.timezone)}: {[v.header, v.footer].filter(Boolean).join(" / ") || "no extra lines"}</li>)}</ul>}
                </details>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Report templates ({reports.length})</CardTitle><CardDescription>Starting words for a report. The person who signs it changes what is needed.</CardDescription></CardHeader>
        <CardContent className="flex flex-col gap-4 text-sm">
          <ul className="divide-y" aria-label="Report templates">
            {reports.map((t) => {
              const type = templateType(t.type);
              return type && (
                <li key={t.id} className="py-2">
                  <details>
                    <summary className="cursor-pointer">{t.name} · {TEMPLATE_PARTS[type].label}{t.service && ` · ${t.service.name}`}{!t.isActive && " · switched off"}</summary>
                    <ActionForm keep action={actions.updateReportTemplate} hidden={{ id: t.id, version: t.version }} submit="Save" variant="outline" className="my-2 flex max-w-2xl flex-wrap items-end gap-3">
                      <TextField label="Name" name="name" required maxLength={120} defaultValue={t.name} /><TextField label="Only for service code" name="serviceCode" maxLength={20} defaultValue={t.service?.code ?? ""} />
                      <Parts type={type} content={t.content as Record<string, string>} /><CheckField label="In use" name="isActive" defaultChecked={t.isActive} />
                    </ActionForm>
                  </details>
                </li>
              );
            })}
            {!reports.length && <li className="py-2 text-muted-foreground">No template yet.</li>}
          </ul>
          <section aria-label="New report template" className="flex flex-col gap-3">
            <h2 className="font-medium">New template</h2>
            <ChooseForm submit="Use this kind" hidden={{ hospital: hospital.id }}>
              <SelectField label="Kind of report" name="type" defaultValue={newType} key={newType}>{Object.entries(TEMPLATE_PARTS).map(([v, t]) => <option key={v} value={v}>{t.label}</option>)}</SelectField>
            </ChooseForm>
            <ActionForm keep="until-saved" key={newType} action={actions.createReportTemplate} hidden={{ hospitalId: hospital.id, type: newType }} submit="Add template" className="flex max-w-2xl flex-wrap items-end gap-3">
              <TextField label="Name" name="name" required maxLength={120} /><TextField label="Only for service code (optional)" name="serviceCode" maxLength={20} className="w-56" />
              <Parts type={newType} />
            </ActionForm>
          </section>
        </CardContent>
      </Card>
    </>
  );
}
