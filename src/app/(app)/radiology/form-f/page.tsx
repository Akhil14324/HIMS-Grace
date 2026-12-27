import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireActor } from "@/modules/access/current";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";
import { formFRegister } from "@/modules/radiology/service";
import { orRefused } from "@/modules/results/refused";

export const metadata: Metadata = { title: "Form F register" };

export default async function FormFRegisterPage({ searchParams }: PageProps<"/radiology/form-f">) {
  await requireUser();
  const actor = await requireActor();
  const branch = await shownBranch(await myBranches(actor));
  const { month } = await searchParams;
  const register = branch ? await orRefused(formFRegister(actor, branch, typeof month === "string" ? month : undefined)) : null;
  if (!branch || !register) return <AccessDenied title="Form F register" needs="This page is for Radiologists and Radiology Technicians." />;
  return (
    <>
      <PageHeader title="Form F register" description={`Ultrasound in pregnancy at ${branch.name}`}><Link className="text-sm underline" href="/radiology">Radiology</Link></PageHeader>
      <Card>
        <CardContent className="flex flex-col gap-3">
          <form className="flex flex-wrap items-end gap-3"><TextField label="Month" name="month" type="month" defaultValue={register.month} /><Button type="submit" size="sm" variant="outline">Show</Button></form>
          <Table aria-label="Form F register">
            <TableHeader><TableRow>{["Number", "Date", "Patient", "Age", "Indication", "Signed by", ""].map((h) => <TableHead key={h}>{h || <span className="sr-only">Open</span>}</TableHead>)}</TableRow></TableHeader>
            <TableBody>
              {register.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono">{r.number}</TableCell><TableCell>{r.content.date}</TableCell>
                  <TableCell>{r.content.patientName} · {r.patient.uhid}</TableCell><TableCell>{r.content.age}</TableCell>
                  <TableCell className="min-w-52 whitespace-normal">{r.content.indication || "—"}</TableCell>
                  <TableCell>{r.signedAt ? r.signedBy?.name : <Badge variant="destructive">Not signed</Badge>}</TableCell>
                  <TableCell>{r.signedAt ? <Link className="underline" prefetch={false} href={`/print/form-f/${r.id}`}>Print</Link> : <Link className="underline" href={`/radiology/orders/${r.serviceRequestId}`}>Open</Link>}</TableCell>
                </TableRow>
              ))}
              {!register.rows.length && <TableRow><TableCell colSpan={7} className="text-muted-foreground">No form in this month.</TableCell></TableRow>}
            </TableBody>
          </Table>
          {register.rows.length === 200 && <p className="text-sm text-muted-foreground">Only the newest 200 of the month are shown.</p>}
        </CardContent>
      </Card>
    </>
  );
}
