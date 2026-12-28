import { randomUUID } from "node:crypto";
import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { param } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { AreaField, Labels, row, Section } from "@/components/shared/sections";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requestBlood } from "@/modules/blood/actions";
import { COMPONENT_LABEL } from "@/modules/blood/policy";
import { encounterInReach } from "@/modules/care/service";
import { requireUser } from "@/modules/identity/service";
import { patientLabels } from "@/modules/patients/service";

export const metadata: Metadata = { title: "Ask for blood" };

export default async function NewBloodPage({ searchParams }: PageProps<"/laboratory/blood/new">) {
  await requireUser();
  const actor = await requireActor();
  const encounter = permits(actor, "blood", "create") ? await encounterInReach(actor, param(await searchParams, "encounter")) : null;
  if (!encounter) return <AccessDenied title="Ask for blood" needs="A doctor asks for blood from the visit or admission of a patient in their care." />;
  const patient = (await patientLabels(actor, [encounter.patientId])).get(encounter.patientId);
  return (
    <>
      <PageHeader title="Ask for blood" description={patient ? `${patient.name} · ${patient.uhid}` : ""} />
      <Section title="What is needed" note="The laboratory tests the patient's group from a new sample, matches the bags and gives them out.">
        <ActionForm action={requestBlood} hidden={{ encounterId: encounter.id, requestKey: randomUUID() }} submit="Send to the laboratory" keep className={row}>
          <SelectField label="Kind" name="component" defaultValue="RED_CELLS"><Labels of={COMPONENT_LABEL} /></SelectField>
          <TextField label="Number of bags" name="units" type="number" min={1} max={20} required defaultValue={1} className="w-32" />
          <SelectField label="How urgent" name="urgency"><option value="ROUTINE">Routine</option><option value="URGENT">Urgent</option><option value="EMERGENCY">Emergency: may be given before matching</option></SelectField>
          <TextField label="Needed by" name="neededAt" type="datetime-local" className="w-52" />
          <AreaField label="Reason" name="reason" required maxLength={500} rows={2} placeholder="Haemoglobin 6.2, surgery tomorrow" />
        </ActionForm>
      </Section>
    </>
  );
}
