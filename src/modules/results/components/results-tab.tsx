/** A patient's signed reports, newest first, and the course of one laboratory value. */
import Link from "next/link";

import { SelectField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { permits, type Actor } from "@/modules/access/service";
import { dateTimeIn } from "@/modules/appointments/policy";

import { ScanImages } from "@/modules/images/components/scan-images";
import { scanIds } from "@/modules/images/service";
import { resultsOf, trendOf } from "../service";
import { FlagBadge } from "./badges";
import { LabTable } from "./lab-table";
import { ReportText } from "./report-text";

export async function ResultsTab({ actor, patientId, parameterId }: { actor: Actor; patientId: string; parameterId?: string }) {
  if (!permits(actor, "result", "read")) return <p className="text-sm">Your role does not show results.</p>;
  const [reports, trend] = await Promise.all([resultsOf(actor, patientId), parameterId ? trendOf(actor, patientId, parameterId) : []]);
  const pictures = await scanIds(reports.filter((r) => r.kind === "radiology").map((r) => r.requestId));
  if (!reports.length) return <p className="text-sm text-muted-foreground">No signed report you can open.</p>;
  const values = new Map(reports.flatMap((r) => (r.kind === "laboratory" ? r.content.lines.map((l) => [l.parameterId, `${l.name} (${r.content.test})`] as const) : [])));
  return (
    <>
      {!!values.size && (
        <Card>
          <CardHeader><CardTitle>One value over time</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3">
            <form className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="tab" value="results" />
              <SelectField label="Value" name="parameter" defaultValue={parameterId ?? ""} key={parameterId}>
                <option value="">Choose…</option>
                {[...values].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </SelectField>
              <Button type="submit" size="sm" variant="outline">Show</Button>
            </form>
            {!!trend.length && (
              <Table aria-label="Value over time">
                <TableHeader><TableRow><TableHead>Collected</TableHead><TableHead>Result</TableHead><TableHead>Normal range</TableHead><TableHead>Flag</TableHead></TableRow></TableHeader>
                <TableBody>
                  {trend.map((t) => (
                    <TableRow key={t.recordId}><TableCell>{dateTimeIn(t.at, t.timezone)}</TableCell><TableCell className="font-medium">{t.line.value} {t.line.unit}</TableCell><TableCell>{t.line.range}</TableCell><TableCell><FlagBadge flag={t.line.flag} /></TableCell></TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle>Reports</CardTitle></CardHeader>
        <CardContent>
          <ul className="divide-y text-sm" aria-label="Reports">
            {reports.map((r, i) => (
              <li key={r.recordId} className="py-3">
                <details open={i === 0}>
                  <summary className="cursor-pointer">
                    <span className="font-medium">{r.content.test}</span> · signed {dateTimeIn(r.signedAt, r.timezone)}{" "}
                    {r.attention && <Badge variant="destructive">{r.kind === "laboratory" ? "Critical value" : "Urgent finding"}</Badge>}{" "}
                    {r.corrected && <Badge variant="secondary">Corrected report</Badge>}
                  </summary>
                  <div className="mt-2 flex flex-col gap-2">
                    {r.kind === "laboratory" ? <LabTable content={r.content} /> : <ReportText content={r.content} />}
                    <ScanImages ids={(pictures.get(r.requestId) ?? [])} />
                    {r.kind === "laboratory" && r.content.comment && <p className="whitespace-pre-wrap">{r.content.comment}</p>}
                    {r.corrected && <p>Corrected because: {r.reason}</p>}
                    <p className="text-muted-foreground">Signed by {r.content.signer?.name} · <Link className="underline" prefetch={false} href={`/print/results/${r.recordId}`}>Print</Link></p>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
