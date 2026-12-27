import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { bookingChoices } from "@/modules/appointments/availability";
import { AppointmentsNav } from "@/modules/appointments/components/nav";
import { PlaceFields } from "@/modules/appointments/components/place-fields";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { PatientPicker } from "@/modules/patients/components/patient-picker";
import { patientLabels } from "@/modules/patients/service";
import * as actions from "@/modules/queue/actions";

export const metadata: Metadata = { title: "Walk-in" };

export default async function WalkInPage({ searchParams }: PageProps<"/appointments/walk-in">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "visit", "create")) {
    return <AccessDenied title="Walk-in" needs="Recording an arrival needs a role such as Receptionist." />;
  }
  const raw = await searchParams;
  const id = typeof raw.patient === "string" ? raw.patient : "";
  const patient = id ? (await patientLabels(actor, [id])).get(id) : undefined;
  const choices = patient ? await bookingChoices(actor) : null;
  const branch = choices ? await shownBranch(choices.branches) : undefined;

  return (
    <>
      <PageHeader title="Walk-in" description={patient ? `${patient.name} · ${patient.uhid}` : "A patient who has arrived without an appointment."}>
        <AppointmentsNav actor={actor} />
      </PageHeader>
      <Card>
        <CardContent className="flex flex-col gap-3 text-sm">
          {!patient || !choices ? (
            <>
              <PatientPicker path="/appointments/walk-in" action="Walk-in for" />
              <p>Not registered yet? <Link className="underline" href="/patients/new">Register the patient</Link> first.</p>
            </>
          ) : (
            <>
              <p><Link className="underline" href="/appointments/walk-in">Choose another patient</Link></p>
              {permits(actor, "billing", "create") && <p>This records the arrival only. <Link className="underline" href={`/billing/counter?patient=${patient.id}`}>Use the billing counter</Link> to take the fee and print the receipt as well.</p>}
              <ActionForm keep action={actions.walkIn} hidden={{ patientId: patient.id }} submit="Check in and issue token">
                <PlaceFields choices={choices} branch={branch?.id} doctorOptional />
                <SelectField label="Visit type" name="type">
                  <option value="OUTPATIENT">Outpatient</option>
                  <option value="EMERGENCY">Emergency</option>
                </SelectField>
              </ActionForm>
              <p className="text-muted-foreground">Priority in the queue is set by clinical staff, not at the desk.</p>
            </>
          )}
        </CardContent>
      </Card>
    </>
  );
}
