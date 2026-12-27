/** Today's figures for the dashboard: one count each, only what the person's role may read. No names. */
import "server-only";

import { visitWhere } from "@/modules/access/policy";
import { authorize, permits, type Actor } from "@/modules/access/service";
import { addDays, localParts, zonedTime } from "@/modules/appointments/policy";
import { countAppointments } from "@/modules/appointments/service";
import { countVisits } from "@/modules/care/service";
import type { myBranches } from "@/modules/organization/service";
import { countWaiting } from "@/modules/queue/service";
import { settingOf } from "@/modules/settings/service";
import { getDb } from "@/server/db/client";

import { S, WHO, type Sql, type Who } from "./define";
import { rupeeText } from "./format";
import { LOW_ITEMS } from "./queries/stock";
import { reachOf } from "./reach";

export type FigureKey = "patients" | "appointments" | "outpatients" | "waiting" | "admitted" | "beds" | "emergency" | "collections" | "laboratory" | "radiology" | "prescriptions" | "stock" | "approvals";
export interface Figure { key: FigureKey; value: string; note: string; href: string }

const DOES_TESTS: Who[] = [...WHO.manage, { needs: [["result", "update"]], at: "department" }];
/** Days an issued prescription waits at the pharmacy, as on its screen. */
const PRESCRIPTION_DAYS = 7;

export async function todaysFigures(actor: Actor, branch: Awaited<ReturnType<typeof myBranches>>[number]): Promise<Figure[]> {
  const db = getDb();
  const place = { id: branch.id, hospitalId: branch.hospital.id }, target = { branchId: branch.id, hospitalId: branch.hospital.id };
  const today = localParts(new Date(), branch.timezone).date;
  const from = zonedTime(today, 0, branch.timezone), to = zonedTime(addDays(today, 1), 0, branch.timezone);
  const reach = (who: Who[]) => reachOf(actor.grants, who, place);
  const one = async (sql: Sql) => (await db.$queryRaw<{ value: unknown }[]>(sql))[0].value;
  const report = (key: string, more = "") => `/reports/${key}?show=1&branch=${branch.id}${more}`;
  const figures: Promise<Figure[]>[] = [];
  const add = (may: boolean, work: () => Promise<Figure | Figure[]>) => { if (may) figures.push(work().then((f) => [f].flat())); };
  const plain = async (key: FigureKey, value: number | Promise<number>, note: string, href: string): Promise<Figure> => ({ key, value: (await value).toLocaleString("en-IN"), note, href });

  const visits = permits(actor, "visit", "read", target) || actor.grants.some((g) => g.resource === "visit" && g.action === "read" && g.branchId === branch.id);
  const inBranch = (resource: "appointment" | "admission") => actor.grants.some((g) => g.resource === resource && g.action === "read" && (g.branchId === branch.id || g.scope === "INSTALLATION" || (g.scope === "HOSPITAL" && g.hospitalId === place.hospitalId)));
  add(!!reach([{ needs: [["patient", "read"]], at: "branch" }]), () => plain("patients", db.patient.count({ where: { mergedIntoId: null } }), "All branches", "/patients"));
  add(inBranch("appointment"), () => plain("appointments", countAppointments(actor, branch.id, from, to), "Today", "/appointments"));
  add(visits, () => plain("outpatients", countVisits(actor, branch.id, "OUTPATIENT", from, to), "Today", "/opd"));
  add(visits, () => plain("waiting", countWaiting(actor, branch.id, branch.timezone), "Now", "/appointments/queue"));
  add(inBranch("admission"), async () => plain("admitted", db.admission.count({ where: { branchId: branch.id, status: "ADMITTED", visit: visitWhere(await authorize(actor, "admission", "read")) } }), "Now", "/ipd"));
  add(inBranch("admission"), async () => {
    const [row] = await db.$queryRaw<{ free: bigint; beds: bigint }[]>`
      SELECT count(*) AS beds, count(*) FILTER (WHERE s."id" IS NULL AND b."state" = 'READY' AND (b."reservedUntil" IS NULL OR b."reservedUntil" < now())) AS free
      FROM bed b JOIN location l ON l."id" = b."locationId" AND l."isActive" LEFT JOIN bed_stay s ON s."bedId" = b."id" AND s."toAt" IS NULL WHERE b."branchId" = ${branch.id}::uuid AND b."isActive"`;
    return plain("beds", Number(row.free), `Free now, of ${row.beds}`, "/ipd");
  });
  add(visits, () => plain("emergency", countVisits(actor, branch.id, "EMERGENCY", from, to), "Today", "/emergency"));

  const money = reach(WHO.counter);
  add(!!money, async () => ({
    key: "collections", note: money!.own ? "Today, your own" : "Today, all counters", href: report("collections", `&from=${today}&to=${today}&by=mode`),
    value: rupeeText(await one(S`SELECT coalesce(sum(CASE WHEN "kind" = 'REFUND' THEN -"amount" ELSE "amount" END), 0) AS value FROM payment
      WHERE "branchId" = ${branch.id}::uuid AND "createdAt" >= ${from.toISOString()}::timestamptz AND "createdAt" < ${to.toISOString()}::timestamptz ${money!.own ? S`AND "createdById" = ${actor.userId}::uuid` : S``}`)),
  }));

  const tests = reach(DOES_TESTS);
  add(!!tests, async () => {
    const own = tests!.departments;
    // A department sees the card of the kind of work it does.
    const rows = await db.$queryRaw<{ code: "laboratory" | "radiology"; open: bigint }[]>(S`
      SELECT m."code", (SELECT count(*) FROM work_item w JOIN service v ON v."id" = w."serviceId" WHERE v."moduleId" = m."id" AND w."branchId" = ${branch.id}::uuid AND w."requestId" IS NOT NULL AND w."visitId" IS NOT NULL
          AND w."status" NOT IN ('COMPLETED', 'CANCELLED', 'REJECTED') ${own ? S`AND w."destinationDepartmentId" = ANY(${own}::uuid[])` : S``}) AS open
      FROM module m WHERE m."code" IN ('laboratory', 'radiology')
        ${own ? S`AND EXISTS (SELECT 1 FROM service_department d JOIN service v ON v."id" = d."serviceId" WHERE v."moduleId" = m."id" AND d."isActive" AND d."departmentId" = ANY(${own}::uuid[]))` : S``}`);
    return Promise.all(rows.map((r) => plain(r.code, Number(r.open), "Not finished", `/${r.code}`)));
  });

  add(!!reach([{ needs: [["dispensing", "update"]], at: "counter" }]), async () => plain("prescriptions", Number(await one(S`
    SELECT count(*) AS value FROM prescription p LEFT JOIN admission a ON a."id" = p."admissionId"
    WHERE p."branchId" = ${branch.id}::uuid AND p."status" = 'ISSUED' AND p."issuedAt" >= now() - make_interval(days => ${PRESCRIPTION_DAYS}::int) AND a."status" IS DISTINCT FROM 'ADMITTED'
      AND EXISTS (SELECT 1 FROM prescription_line l WHERE l."prescriptionId" = p."id" AND l."stoppedAt" IS NULL AND coalesce((
        SELECT sum(s."quantity" - coalesce((SELECT sum(r."quantity") FROM sale_return_line r WHERE r."saleLineId" = s."id"), 0)) FROM pharmacy_sale_line s WHERE s."prescriptionLineId" = l."id"), 0) < coalesce(l."quantity", 0.001))`)), "Not fully given", "/pharmacy"));

  add(!!reach(WHO.stock), async () => {
    const days = await settingOf("stock.nearExpiryDays", target);
    const [row] = await db.$queryRaw<{ low: bigint; expiring: bigint }[]>(S`SELECT (SELECT count(*) FROM (${LOW_ITEMS({ branchId: branch.id, today })}) t) AS low, (
      SELECT count(*) FROM stock_balance k JOIN store s ON s."id" = k."storeId" JOIN item_batch n ON n."id" = k."batchId" WHERE s."branchId" = ${branch.id}::uuid AND k."quantity" > 0 AND n."expiry" <= ${today}::date + ${days}::int) AS expiring`);
    return plain("stock", Number(row.low) + Number(row.expiring), `${row.low} low, ${row.expiring} near expiry`, report(row.low ? "below-minimum" : "near-expiry"));
  });

  add(permits(actor, "approval", "approve", target), () => plain("approvals", db.approvalRequest.count({ where: { branchId: branch.id, status: "PENDING", requestedById: { not: actor.userId } } }), "Waiting for you", "/billing/approvals"));
  return (await Promise.all(figures)).flat();
}
