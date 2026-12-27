import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { RegisterForm } from "@/modules/patients/components/register-form";
import { coverageChoices, registrationChoices } from "@/modules/patients/service";

export const metadata: Metadata = { title: "Register patient" };

export default async function NewPatientPage() {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "patient", "create")) {
    return <AccessDenied title="Register patient" needs="Registering a patient needs the Receptionist role." />;
  }
  const [choices, payers] = await Promise.all([registrationChoices(actor), permits(actor, "coverage", "create") ? coverageChoices(actor) : null]);
  return (
    <>
      <PageHeader title="Register patient" description="Use fictional details only. A Patient ID is given when the record is saved.">
        <Link className="text-sm underline" href="/patients">Back to search</Link>
      </PageHeader>
      <Card>
        <CardContent><RegisterForm choices={choices} payers={payers} requestKey={randomUUID()} /></CardContent>
      </Card>
    </>
  );
}
