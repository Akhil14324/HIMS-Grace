/**
 * What the pharmacy reads of prescriptions, which doctors write in their own module. Nothing here
 * changes one. What was given is always counted from the sales, less what came back.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";
import { D, type Amount } from "@/modules/billing/money";
import { getDb } from "@/server/db/client";

type Tx = Prisma.TransactionClient;
export const WAITING_DAYS = 7;

/** Given so far, by prescription line. */
export async function givenOf(lineIds: string[], db: Tx = getDb()): Promise<Map<string, Amount>> {
  if (!lineIds.length) return new Map();
  const rows = await db.$queryRaw<{ id: string; given: Amount }[]>`
    SELECT l."prescriptionLineId" AS id, sum(l."quantity" - coalesce(r.back, 0)) AS given
    FROM pharmacy_sale_line l LEFT JOIN (SELECT "saleLineId", sum("quantity") AS back FROM sale_return_line GROUP BY "saleLineId") r ON r."saleLineId" = l."id"
    WHERE l."prescriptionLineId" = ANY(${lineIds}::uuid[]) GROUP BY l."prescriptionLineId"`;
  return new Map(rows.map((r) => [r.id, D(r.given)]));
}

export interface Waiting { id: string; number: string; issuedAt: Date; patient: string; uhid: string; doctor: string; lines: bigint; started: boolean }

/**
 * Issued in the last days and not fully given, newest last. In-patients are left out while they are
 * admitted: the ward asks for their medicines.
 */
export const waitingPrescriptions = (branchId: string) => getDb().$queryRaw<Waiting[]>`
  SELECT p."id", p."number", p."issuedAt", concat_ws(' ', t."givenName", t."familyName") AS patient, t."uhid", u."name" AS doctor, count(l."id") AS lines, bool_or(coalesce(g.given, 0) > 0) AS started
  FROM prescription p JOIN prescription_line l ON l."prescriptionId" = p."id" AND l."stoppedAt" IS NULL
  JOIN patient t ON t."id" = p."patientId" JOIN "user" u ON u."id" = p."doctorId"
  LEFT JOIN admission a ON a."id" = p."admissionId"
  LEFT JOIN LATERAL (
    SELECT sum(s."quantity" - coalesce((SELECT sum(r."quantity") FROM sale_return_line r WHERE r."saleLineId" = s."id"), 0)) AS given FROM pharmacy_sale_line s WHERE s."prescriptionLineId" = l."id"
  ) g ON true
  WHERE p."branchId" = ${branchId}::uuid AND p."status" = 'ISSUED' AND p."issuedAt" >= now() - make_interval(days => ${WAITING_DAYS}) AND a."status" IS DISTINCT FROM 'ADMITTED'
  GROUP BY p."id", t."id", u."id" HAVING bool_or(coalesce(g.given, 0) < coalesce(l."quantity", 0.001))
  ORDER BY p."issuedAt" DESC LIMIT 50`;

export const prescriptionById = (id: string) => getDb().prescription.findUnique({
  where: { id }, include: { doctor: { select: { name: true } }, prescriptionLines: { include: { item: true }, orderBy: { rank: "asc" } } },
});

/** Issued prescriptions of patients the caller has already been allowed to open, newest first. */
export const prescriptionsOf = (patientIds: string[], branchIds: string[]) => getDb().prescription.findMany({
  where: { patientId: { in: patientIds }, branchId: { in: branchIds }, status: "ISSUED" }, select: { id: true, number: true, issuedAt: true, patientId: true, doctor: { select: { name: true } } }, orderBy: { issuedAt: "desc" }, take: 30,
});
export const prescriptionByNumber = (number: string, branchIds: string[]) => getDb().prescription.findFirst({
  where: { number: { equals: number, mode: "insensitive" }, branchId: { in: branchIds }, status: "ISSUED" }, select: { id: true, number: true, issuedAt: true, patientId: true, doctor: { select: { name: true } } },
});

/** Said before the patient is checked: a prescription no longer in force does not open its patient either. */
export function requireInForce(prescription: { status: string; branchId: string }, branchId: string) {
  if (prescription.branchId !== branchId) throw new Invalid("That prescription belongs to another branch. Choose that branch above.");
  const { status } = prescription;
  if (status !== "ISSUED") throw new Invalid(status === "REPLACED" ? "The doctor has replaced this prescription. Open the new one." : status === "CANCELLED" ? "The doctor has cancelled this prescription." : "This prescription is not issued yet.");
}

/**
 * Holds the lines until the sale is saved, so that two counters cannot give the same medicine and a
 * doctor cannot stop it meanwhile. Refuses what may not be given any more.
 */
export async function claimLines(tx: Tx, wanted: Map<string, Amount>, about: { patientIds: string[]; branchId: string }) {
  const ids = [...wanted.keys()].sort();
  if (!ids.length) return new Map<string, { itemId: string | null; medicineName: string }>();
  await tx.$queryRaw`SELECT p."id" FROM prescription p WHERE p."id" IN (SELECT "prescriptionId" FROM prescription_line WHERE "id" = ANY(${ids}::uuid[])) ORDER BY p."id" FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM prescription_line WHERE "id" = ANY(${ids}::uuid[]) ORDER BY "id" FOR UPDATE`;
  const rows = await tx.prescriptionLine.findMany({ where: { id: { in: ids } }, include: { prescription: true } });
  const given = await givenOf(ids, tx);
  for (const id of ids) {
    const line = rows.find((r) => r.id === id);
    if (!line || !about.patientIds.includes(line.prescription.patientId) || line.prescription.branchId !== about.branchId) throw new Invalid("That prescription is not this patient's.");
    requireInForce(line.prescription, about.branchId);
    if (line.stoppedAt) throw new Invalid(`The doctor has stopped ${line.medicineName}.`);
    const left = line.quantity?.minus(given.get(id) ?? 0);
    if (left && wanted.get(id)!.gt(left)) throw new Invalid(left.gt(0) ? `${line.medicineName}: only ${left} is still to be given on this prescription.` : `${line.medicineName} was already given in full.`);
  }
  return new Map(rows.map((r) => [r.id, { itemId: r.itemId, medicineName: r.medicineName }]));
}
