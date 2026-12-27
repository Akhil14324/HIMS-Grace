import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { dateTimeIn } from "@/modules/appointments/policy";
import { requireUser } from "@/modules/identity/service";
import { Paper } from "@/modules/printing/components/paper";
import { LabTable } from "@/modules/results/components/lab-table";
import { ReportText } from "@/modules/results/components/report-text";
import { orRefused } from "@/modules/results/refused";
import { Signature } from "@/modules/images/components/signature";
import { printReport } from "@/modules/results/service";

/** The title becomes the PDF's file name, so it carries no patient name. */
export const metadata: Metadata = { title: "Report" };

export default async function PrintReportPage({ params, searchParams }: PageProps<"/print/results/[id]">) {
  await requireUser();
  const actor = await requireActor();
  const { id } = await params;
  const { version } = await searchParams;
  const print = await orRefused(printReport(actor, id, Number(version) || undefined));
  if (!print) return <main className="p-6"><AccessDenied title="Report" needs="This report does not exist, is not signed yet, or your role does not open it." /></main>;
  const { report, patient } = print;
  const zone = report.timezone;
  const at = (iso: string) => dateTimeIn(new Date(iso), zone);
  const rows: [string, string][] = [
    ["Patient", `${patient.givenName} ${patient.familyName ?? ""}`.trim()], ["Patient ID", patient.uhid], ["Age and sex", `${report.content.age}, ${patient.sex.toLowerCase()}`],
    ["Ordered by", report.orderedBy], ["Order", report.orderNumber],
    ...(report.kind === "laboratory"
      ? [["Sample", `${report.content.sampleNumber} (${report.content.sampleType})`], ["Collected", at(report.content.collectedAt)], ...(report.content.receivedAt ? [["Received", at(report.content.receivedAt)]] : [])] as [string, string][]
      : [["Study", report.content.studyNumber], ["Done", at(report.content.performedAt)]] as [string, string][]),
    ["Reported", dateTimeIn(report.signedAt, zone)],
  ];
  const { signer } = report.content;
  return (
    <Paper
      letterhead={print.letterhead} title={report.kind === "laboratory" ? "Laboratory report" : "Radiology report"} copy={print.copy}
      mark={[report.corrected && "Corrected report", print.replaced && "Replaced by a later report"].filter(Boolean).join(" · ") || undefined}
      back={{ href: `/patients/${patient.mergedIntoId ?? patient.id}?tab=results`, label: "Patient's results" }}
    >
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1">
        {rows.map(([label, value]) => <div key={label} className="flex gap-2"><dt className="w-24 shrink-0 font-medium">{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <h2 className="border-t border-black pt-3 text-base font-semibold">{report.content.test}</h2>
      {report.corrected && report.reason && <p>Corrected because: {report.reason}</p>}
      {report.kind === "laboratory" ? (
        <>
          <LabTable content={report.content} paper />
          {report.content.method && <p>Method: {report.content.method}</p>}
          {report.content.comment && <p className="whitespace-pre-wrap">{report.content.comment}</p>}
          {report.content.outsideLab && <p>Tested at {report.content.outsideLab}.</p>}
        </>
      ) : <ReportText content={report.content} />}
      <div className="break-inside-avoid pt-8 text-right">
        <Signature id={signer?.signatureId} />
        <p className="font-semibold">{signer?.name}</p>
        {signer?.qualification && <p>{signer.qualification}</p>}
        <p>Registration number: {signer?.registrationNumber ?? "not recorded"}</p>
        <p>Signed electronically, {dateTimeIn(report.signedAt, zone)}</p>
      </div>
    </Paper>
  );
}
