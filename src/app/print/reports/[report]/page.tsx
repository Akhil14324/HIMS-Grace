import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied as Refused } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { Paper } from "@/modules/printing/components/paper";
import { letterheadOf } from "@/modules/printing/service";
import { ReportTable, Totals } from "@/modules/reports/components/report-table";
import { shown } from "@/modules/reports/format";
import { paramsOf, PRINT_ROWS, viewReport } from "@/modules/reports/service";

export const metadata: Metadata = { title: "Report" };

export default async function PrintReportPage({ params, searchParams }: PageProps<"/print/reports/[report]">) {
  await requireUser();
  const actor = await requireActor();
  const { report: key } = await params;
  const asked = paramsOf(await searchParams);
  let result: Awaited<ReturnType<typeof viewReport>>;
  try {
    result = await viewReport(actor, key, asked, { print: true });
  } catch (error) {
    if (error instanceof Invalid) return <main className="p-6 text-sm"><p>{error.message}</p></main>;
    if (!(error instanceof Refused)) throw error;
    return <main className="p-6"><AccessDenied title="Report" needs="Your role does not open this report." /></main>;
  }
  const { report, branch, query } = result;
  const day = (value: string) => shown(new Date(`${value}T00:00:00Z`), "date", "UTC");
  const about = [
    report.filters.includes("dates") ? `${day(query.fromDay)} to ${day(query.toDay)}` : null, report.by ? `By ${report.by[query.by].toLowerCase()}` : null,
    query.departmentId || query.doctorId || query.payerId || query.staffId || query.mode ? "Part only: filters were chosen" : null, query.own ? "Own counter only" : null, `Made ${dateTimeIn(new Date(), branch.timezone)}`,
  ].filter(Boolean).join(" · ");
  return (
    <Paper wide letterhead={await letterheadOf(branch.id, "report")} title={report.title} back={{ href: `/reports/${key}?${new URLSearchParams({ show: "1", ...asked })}`, label: "Back to the report" }}>
      <p>{about}</p>
      <Totals count={result.count} totals={result.totals} timeZone={branch.timezone} />
      <div className="text-[10px] [&_[data-slot=table-container]]:overflow-visible [&_table]:text-[10px] [&_td]:p-1 [&_td:not(.tabular-nums)]:min-w-0 [&_th]:h-auto [&_th]:p-1 [&_th]:whitespace-normal"><ReportTable title={report.title} columns={result.columns} rows={result.rows} timeZone={branch.timezone} /></div>
      {result.count > result.rows.length && <p className="font-semibold">Only the first {PRINT_ROWS.toLocaleString("en-IN")} of {result.count.toLocaleString("en-IN")} lines are printed. The totals are of all of them.</p>}
    </Paper>
  );
}
