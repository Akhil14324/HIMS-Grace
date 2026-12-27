import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AccessDenied } from "@/components/shared/access-denied";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied as Refused } from "@/modules/access/service";
import { localParts } from "@/modules/appointments/policy";
import { PAYMENT_MODES } from "@/modules/billing/service";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { reportOf } from "@/modules/reports/catalogue";
import { ReportTable, Totals } from "@/modules/reports/components/report-table";
import { shown } from "@/modules/reports/format";
import { EXPORT_ROWS, filterChoices, openReport, PAGE_ROWS, paramsOf, viewReport } from "@/modules/reports/service";

export async function generateMetadata({ params }: PageProps<"/reports/[report]">): Promise<Metadata> {
  return { title: reportOf((await params).report)?.title ?? "Report" };
}

const Options = ({ rows, all }: { rows: { id: string; name: string }[]; all: string }) => (
  <><option value="">{all}</option>{rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</>
);

export default async function ReportPage({ params, searchParams }: PageProps<"/reports/[report]">) {
  await requireUser();
  const actor = await requireActor();
  const { report: key } = await params;
  const found = reportOf(key);
  if (!found) notFound();
  const query = await searchParams;
  const asked = paramsOf(query);
  let opened: Awaited<ReturnType<typeof openReport>>;
  try {
    opened = await openReport(actor, key);
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return <AccessDenied title={found.title} needs="Your role does not open this report."><Link className="underline" href="/reports">All reports</Link></AccessDenied>;
  }
  const { report, branches } = opened;
  const branch = (await shownBranch(branches, asked.branch)) ?? branches[0];
  const choices = await filterChoices(actor, key, branch.id);
  const today = localParts(new Date(), branch.timezone).date;
  // The month so far, until someone chooses.
  const filled = { from: `${today.slice(0, 8)}01`, to: today, ...asked, branch: branch.id };
  const has = (f: (typeof report.filters)[number]) => report.filters.includes(f);

  let result: Awaited<ReturnType<typeof viewReport>> | null = null;
  let problem: string | null = null;
  if (query.show) {
    try {
      result = await viewReport(actor, key, filled, { page: Number(query.page) });
    } catch (error) {
      if (!(error instanceof Invalid)) throw error;
      problem = error.message;
    }
  }
  const address = (extra: Record<string, string> = {}) => new URLSearchParams({ ...filled, ...extra }).toString();
  const pages = result ? Math.max(1, Math.ceil(result.count / PAGE_ROWS)) : 1;

  return (
    <>
      <PageHeader title={report.title} description={report.about}>
        <Link className="text-sm underline" href="/reports">All reports</Link>
      </PageHeader>
      <Card>
        <CardContent>
          {/* A plain GET form: the address then holds only dates, places, staff and payers. */}
          <form key={address()} className="flex flex-wrap items-end gap-3" action={`/reports/${key}`}>
            <input type="hidden" name="show" value="1" />
            {branches.length > 1 ? (
              <SelectField label="Branch" name="branch" defaultValue={branch.id}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</SelectField>
            ) : <input type="hidden" name="branch" value={branch.id} />}
            {has("dates") && <TextField label="From" type="date" name="from" defaultValue={filled.from} required className="w-40" />}
            {has("dates") && <TextField label="To" type="date" name="to" defaultValue={filled.to} required className="w-40" />}
            {report.by && <SelectField label="Show by" name="by" defaultValue={asked.by}>{Object.entries(report.by).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</SelectField>}
            {(has("department") || has("asking")) && <SelectField label={has("asking") ? "Asked by department" : "Department"} name="department" defaultValue={asked.department}><Options rows={choices.departments} all="All" /></SelectField>}
            {has("doctor") && <SelectField label="Doctor" name="doctor" defaultValue={asked.doctor}><Options rows={choices.doctors} all="All" /></SelectField>}
            {has("payer") && <SelectField label="Payer" name="payer" defaultValue={asked.payer}><Options rows={choices.payers} all="All" /></SelectField>}
            {has("mode") && <SelectField label="Way of paying" name="mode" defaultValue={asked.mode}><option value="">All</option>{PAYMENT_MODES.map((m) => <option key={m} value={m}>{shown(m, "text", "UTC")}</option>)}</SelectField>}
            {has("staff") && !choices.own && <SelectField label="Cashier" name="staff" defaultValue={asked.staff}><Options rows={choices.staff} all="All" /></SelectField>}
            <Button type="submit">Show</Button>
            {choices.own && <Badge variant="outline">Only your own counter</Badge>}
          </form>
        </CardContent>
      </Card>
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      {!result && !problem && <p className="text-sm text-muted-foreground">Choose what you need and press Show. Nothing is loaded before that.</p>}
      {result && (
        <Card>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <Totals count={result.count} totals={result.totals} timeZone={branch.timezone} />
              {result.count > 0 && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" asChild><a href={`/print/reports/${key}?${address()}`}>Print view</a></Button>
                  {result.count <= EXPORT_ROWS
                    ? <Button variant="outline" size="sm" asChild><a href={`/api/reports/${key}?${address()}`} download>Save for Excel (CSV)</a></Button>
                    : <p className="max-w-60 text-xs text-muted-foreground">Too many lines for a file, which holds {EXPORT_ROWS.toLocaleString("en-IN")}. Choose fewer days or a grouped view.</p>}
                </div>
              )}
            </div>
            {result.rows.length
              ? <ReportTable title={report.title} columns={result.columns} rows={result.rows} timeZone={branch.timezone} linkOf={result.linkOf} />
              : <p className="text-sm text-muted-foreground">{result.count ? "There is no such page." : "Nothing recorded for this choice."}</p>}
            {pages > 1 && (
              <nav aria-label="Pages" className="flex items-center gap-3 text-sm">
                {result.page > 1 && <Link className="underline" href={`/reports/${key}?${address({ show: "1", page: String(result.page - 1) })}`}>Previous</Link>}
                <span>Page {result.page} of {pages.toLocaleString("en-IN")}</span>
                {result.page < pages && <Link className="underline" href={`/reports/${key}?${address({ show: "1", page: String(result.page + 1) })}`}>Next</Link>}
              </nav>
            )}
          </CardContent>
        </Card>
      )}
    </>
  );
}
