import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { dayIn } from "@/modules/inpatient/components/board";
import { InpatientNav } from "@/modules/inpatient/components/nav";
import { ADMISSION_LABEL, KIND_LABEL } from "@/modules/inpatient/policy";
import { listAdmissions } from "@/modules/inpatient/service";
import { shownBranch } from "@/modules/organization/current";

export const metadata: Metadata = { title: "In-patients" };

export default async function AdmissionsPage({ searchParams }: PageProps<"/ipd/admissions">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "admission", "read")) return <AccessDenied title="In-patients" needs="Admissions need a role such as Receptionist, Doctor, Nurse or Billing Executive." />;
  const branch = await shownBranch(await branchesWith(actor, "admission", "read"));
  if (!branch) return <AccessDenied title="In-patients" needs="Your role opens no branch." />;
  const { show } = await searchParams;
  const views = [["", "Admitted now"], ...(actor.grants.some((g) => g.role === "DOCTOR") ? [["mine", "My patients"]] : []), ["all", "With recent discharges"]];
  const rows = await listAdmissions(actor, { branchId: branch.id, all: show === "all", mine: show === "mine" });
  return (
    <>
      <LiveRefresh topics={["bed", "ward"]} branch={branch.id} />
      <PageHeader title="In-patients" description={`${branch.name}. The 50 latest.`}><InpatientNav actor={actor} /></PageHeader>
      <nav aria-label="Which patients" className="flex flex-wrap gap-4 text-sm">
        {views.map(([key, label]) => <Link key={key} href={key ? `/ipd/admissions?show=${key}` : "/ipd/admissions"} aria-current={(show ?? "") === key ? "page" : undefined} className={(show ?? "") === key ? "font-semibold" : "text-muted-foreground underline"}>{label}</Link>)}
      </nav>
      <Card>
        <CardContent>
          <Table aria-label="In-patients">
            <TableHeader><TableRow><TableHead>Admission</TableHead><TableHead>Patient</TableHead><TableHead>Bed</TableHead><TableHead>Doctor</TableHead><TableHead>Admitted</TableHead><TableHead>Expected out</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.map((a) => (
                <TableRow key={a.id}>
                  <TableCell><Link className="font-mono underline" href={`/ipd/admissions/${a.id}`}>{a.number}</Link></TableCell>
                  <TableCell>{a.patient ? `${a.patient.name} · ${a.patient.uhid}` : "Not open to your role"}</TableCell>
                  <TableCell>{a.bed ? `${a.bed.code}, ${a.bed.location.name}` : "—"}</TableCell>
                  <TableCell>{a.mainDoctor.name}, {a.department.name}</TableCell>
                  <TableCell>{dateTimeIn(a.admittedAt, branch.timezone)} · {KIND_LABEL[a.kind]}</TableCell>
                  <TableCell>{a.dischargedAt ? "—" : a.expectedDischargeOn ? dayIn(a.expectedDischargeOn) : "Not said"}</TableCell>
                  <TableCell><Badge variant={a.status === "ADMITTED" ? "secondary" : "outline"}>{ADMISSION_LABEL[a.status]}</Badge></TableCell>
                </TableRow>
              ))}
              {!rows.length && <TableRow><TableCell colSpan={7} className="text-muted-foreground">No in-patients.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
