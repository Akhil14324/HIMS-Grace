import type { Metadata } from "next";
import Link from "next/link";


import { AccessDenied } from "@/components/shared/access-denied";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { RegisterForm } from "@/modules/patients/components/register-form";

export const metadata: Metadata = { title: "Register patient" };

export default async function NewPatientPage() {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "patient", "create")) {
    return <AccessDenied title="Register patient" needs="Registering a patient needs the Receptionist role." />;
  }
  return (
    <>
      <PageHeader title="Register patient" description="Use fictional details only. A Patient ID is given when the record is saved.">
        <Link className="text-sm underline" href="/patients">Back to search</Link>
      </PageHeader>
      <Card>
        <CardContent><RegisterForm /></CardContent>
      </Card>
    </>
  );
}
