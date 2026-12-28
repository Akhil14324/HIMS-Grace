import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { Back, ChooseForm, param, withParams } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dateTimeIn } from "@/modules/appointments/policy";
import { AUDIT_OUTCOMES, browseAudit } from "@/modules/audit/review";
import { words } from "@/modules/settings/catalogue";

export const metadata: Metadata = { title: "Audit log" };
const PATH = "/administration/audit";

export default async function AuditPage({ searchParams }: PageProps<"/administration/audit">) {
  await requireUser();
  const actor = await requireActor();
  if (!permits(actor, "audit-log", "read")) return <AccessDenied title="Audit log" needs="The log is read by a Super Admin, a Hospital Admin or a Department Manager." />;
  const raw = await searchParams;
  const filter = Object.fromEntries(["from", "to", "person", "action", "outcome"].map((n) => [n, param(raw, n)]));
  const { rows, next } = await browseAudit(actor, { ...filter, after: param(raw, "after") });
  return (
    <>
      <PageHeader title="Audit log" description="Who did what, and when. Nobody can change it. It holds record numbers, never patient details."><Back /></PageHeader>
      <ChooseForm>
        <TextField label="From" name="from" type="date" defaultValue={filter.from} key={`f${filter.from}`} />
        <TextField label="To" name="to" type="date" defaultValue={filter.to} key={`t${filter.to}`} />
        <TextField label="Employee ID" name="person" maxLength={40} defaultValue={filter.person} key={`p${filter.person}`} />
        <TextField label="Action begins with" name="action" maxLength={60} placeholder="price" defaultValue={filter.action} key={`a${filter.action}`} />
        <SelectField label="Outcome" name="outcome" defaultValue={filter.outcome} key={`o${filter.outcome}`}><option value="">Any</option>{AUDIT_OUTCOMES.map((o) => <option key={o} value={o}>{words(o)}</option>)}</SelectField>
      </ChooseForm>
      <Card>
        <CardHeader><CardTitle>Entries</CardTitle><CardDescription>Newest first, 50 at a time. <a className="underline" href={withParams(`${PATH}/export`, filter)}>Save these entries as a CSV file</a> (up to 10,000; the copy is recorded too).</CardDescription></CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Table aria-label="Audit entries">
            <TableHeader><TableRow><TableHead>When</TableHead><TableHead>Who</TableHead><TableHead>Action</TableHead><TableHead>Outcome</TableHead><TableHead>Record</TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{dateTimeIn(r.occurredAt, "Asia/Kolkata")}</TableCell>
                  <TableCell>{r.actor ? <>{r.actor.name}<span className="block text-xs text-muted-foreground">{r.actor.employeeId}{r.openedBy && `, login opened by ${r.openedBy.name} (${r.openedBy.employeeId})`}</span></> : "Not signed in"}</TableCell>
                  <TableCell className="font-mono text-xs">{r.action}</TableCell>
                  <TableCell><Badge variant={r.outcome === "SUCCESS" ? "outline" : "destructive"}>{words(r.outcome)}</Badge></TableCell>
                  <TableCell className="max-w-md whitespace-normal break-all text-xs">{words(r.entityType)} {r.entityId ?? ""}{r.metadata && <span className="block text-muted-foreground">{JSON.stringify(r.metadata)}</span>}</TableCell>
                </TableRow>
              ))}
              {!rows.length && <TableRow><TableCell colSpan={5} className="text-muted-foreground">No entry you may see matches.</TableCell></TableRow>}
            </TableBody>
          </Table>
          <nav aria-label="Pages" className="flex gap-4 text-sm">
            {param(raw, "after") && <Link className="underline" href={withParams(PATH, filter)}>Newest</Link>}
            {next && <Link className="underline" href={withParams(PATH, filter, { after: next })}>Older</Link>}
          </nav>
        </CardContent>
      </Card>
    </>
  );
}
