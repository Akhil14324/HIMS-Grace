/** The same report as a file for a spreadsheet. The service checks permission and records it. */
import { Invalid } from "@/modules/access/errors";
import { AccessDenied, loadActor } from "@/modules/access/service";
import { requiredStep } from "@/modules/identity/policy";
import { peekCurrentUser, secondFactorRequired } from "@/modules/identity/service";
import { csvLine, csvRow } from "@/modules/reports/format";
import { exportReport, paramsOf } from "@/modules/reports/service";

const refuse = (message: string, status: number) => new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function GET(request: Request, { params }: RouteContext<"/api/reports/[report]">) {
  const user = await peekCurrentUser();
  if (!user || requiredStep(user, secondFactorRequired())) return refuse("Sign in again to save this report.", 401);
  // A cookie alone would let another site start an export for someone who is signed in.
  if (request.headers.get("sec-fetch-site") === "cross-site") return refuse("Open the report in this system first.", 403);
  const { report: key } = await params;
  try {
    const { report, branch, query, columns, rows } = await exportReport(await loadActor(user.id, user.sessionId), key, paramsOf(Object.fromEntries(new URL(request.url).searchParams)));
    const encoder = new TextEncoder();
    let at = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        // The mark in front makes Excel read rupee signs and other scripts correctly.
        if (at === 0) controller.enqueue(encoder.encode(`\uFEFF${csvLine(columns.map((c) => c.label))}`));
        controller.enqueue(encoder.encode(rows.slice(at, at + 1000).map((r) => csvRow(r, columns, branch.timezone)).join("")));
        at += 1000;
        if (at >= rows.length) controller.close();
      },
    });
    const period = report.filters.includes("dates") ? `${query.fromDay}_${query.toDay}` : query.today;
    return new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${report.key}_${period}.csv"`, "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof AccessDenied) return refuse(error.message, 403);
    if (error instanceof Invalid) return refuse(error.message, 422);
    throw error;
  }
}
