import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { PatientDirectory } from "@/modules/patients/components/directory";
import { browsePatients, directoryBranches } from "@/modules/patients/service";
import { moduleRegistry, platformCapabilities } from "@/modules/registry";

export const metadata: Metadata = { title: "Patient Management" };

export default async function PatientsPage() {
  await requireUser();
  const actor = await requireActor();

  if (!permits(actor, "patient", "read")) {
    return (
      <>
        <PageHeader title="Patient Management" description="Patient registration is built. Your role does not open patient records.">
          <Badge variant="outline">No access for your role</Badge>
        </PageHeader>
        <Card>
          <CardHeader>
            <CardTitle>Who can use it</CardTitle>
            <CardDescription>This is deliberate: administering accounts does not give access to patients.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <p>Sign in as a Receptionist to register and edit patients, or as a Hospital Admin to view them and approve merges.</p>
            {permits(actor, "user", "create") && <Link className="underline" href="/administration/users">Create those accounts in Users and roles</Link>}
          </CardContent>
        </Card>
      </>
    );
  }

  const canRegister = permits(actor, "patient", "create");
  const planned = [...moduleRegistry, ...platformCapabilities].filter((m) => m.section === "patients" && m.status === "planned");
  return (
    <>
      <PageHeader title="Patient Management" description="Search before registering. Open a patient to edit, record consent or print. Fictional data only.">
        <div className="flex flex-wrap items-center gap-3">
          {permits(actor, "patient-merge", "read") && <Button variant="outline" asChild><Link href="/patients/merges">Merge requests</Link></Button>}
          {permits(actor, "feedback", "read") && <Button variant="outline" asChild><Link href="/patients/feedback">Feedback</Link></Button>}
          {canRegister && <Button asChild><Link href="/patients/new">Register Patient</Link></Button>}
        </div>
      </PageHeader>
      <Card>
        <CardHeader>
          <CardTitle>Patient directory</CardTitle>
          {permits(actor, "patient-merge", "create") && <CardDescription>To report a duplicate, open the record and request a merge.</CardDescription>}
        </CardHeader>
        <CardContent>
          <PatientDirectory initial={await browsePatients(actor)} branches={await directoryBranches(actor)} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Not built yet</CardTitle>
          <CardDescription>Planned patient modules.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y text-sm">
            {planned.map((m) => (
              <li key={m.code} className="flex justify-between gap-3 py-2"><span>{m.name}</span><span className="text-muted-foreground">Phase {m.phase}</span></li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
