/** Finds the one price or fee in force. A charge copies it, so later changes never reach old bills. */
import "server-only";

import type { ConsultationKind, Prisma } from "@/generated/prisma/client";
import { settingOf } from "@/modules/settings/service";
import { getDb } from "@/server/db/client";

type Db = Prisma.TransactionClient;
const during = (at: Date) => ({ effectiveFrom: { lte: at }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }] });

export interface PriceQuestion {
  hospitalId: string;
  branchId: string;
  payerId?: string | null;
  at?: Date;
}

/** The payer's own list first, then the hospital's standard one. */
async function lists(q: PriceQuestion, db: Db): Promise<string[]> {
  const [payer, standard] = await Promise.all([
    q.payerId ? db.payer.findFirst({ where: { id: q.payerId, hospitalId: q.hospitalId }, select: { priceList: { select: { id: true, isActive: true } } } }) : null,
    db.priceList.findFirst({ where: { hospitalId: q.hospitalId, isStandard: true, isActive: true }, select: { id: true } }),
  ]);
  return [...new Set([payer?.priceList?.isActive ? payer.priceList.id : null, standard?.id].filter((id): id is string => !!id))];
}

/** Prices of several services or packages at once. A missing entry means it cannot be billed. */
export async function pricesOf(ids: { serviceIds?: string[]; packageIds?: string[] }, q: PriceQuestion, db: Db = getDb()): Promise<Map<string, Prisma.Decimal>> {
  const order = await lists(q, db);
  const rows = order.length ? await db.price.findMany({ where: { AND: [
    { priceListId: { in: order } }, { OR: [{ branchId: q.branchId }, { branchId: null }] }, during(q.at ?? new Date()),
    { OR: [{ serviceId: { in: ids.serviceIds ?? [] } }, { packageId: { in: ids.packageIds ?? [] } }] },
  ] } }) : [];
  // The payer's list wins over the standard one; within a list the branch's price wins.
  const rank = (r: (typeof rows)[number]) => order.indexOf(r.priceListId) * 2 + (r.branchId ? 0 : 1);
  const found = new Map<string, Prisma.Decimal>();
  for (const row of rows.sort((a, b) => rank(a) - rank(b))) {
    const id = (row.serviceId ?? row.packageId)!;
    if (!found.has(id)) found.set(id, row.amount);
  }
  return found;
}

export async function feeOf(doctorId: string, kind: ConsultationKind, q: PriceQuestion, db: Db = getDb()) {
  const order = await lists(q, db);
  const rows = order.length ? await db.doctorFee.findMany({
    where: { AND: [{ doctorId, branchId: q.branchId, kind, priceListId: { in: order } }, during(q.at ?? new Date())] },
  }) : [];
  return rows.sort((a, b) => order.indexOf(a.priceListId) - order.indexOf(b.priceListId))[0] ?? null;
}

/** A check-up after a stay, with a doctor or department that looked after the patient. Its days and visits are settings of their own. */
async function afterDischarge(
  input: { patientId: string; branchId: string; departmentId: string }, at: Date, place: { branchId: string }, who: { providerId?: string }, db: Db,
): Promise<{ kind: "FOLLOW_UP"; free: boolean } | null> {
  const [days, visits] = await Promise.all([settingOf("billing.dischargeFollowUpDays", place, db), settingOf("billing.dischargeFollowUpVisits", place, db)]);
  if (!days) return null;
  const { patientId, branchId, departmentId } = input;
  // Any doctor who looked after the patient there: the main doctor, the second, or the surgeon.
  const stay = await db.admission.findFirst({
    where: { patientId, branchId, status: "DISCHARGED", dischargedAt: { gte: new Date(at.getTime() - days * 86_400_000), lt: at }, visit: { encounters: { some: { departmentId, status: "COMPLETED", ...who } } } },
    orderBy: { dischargedAt: "desc" }, select: { dischargedAt: true },
  });
  if (!stay) return null;
  const used = await db.encounter.count({ where: { patientId, branchId, departmentId, ...who, status: "COMPLETED", visit: { type: "OUTPATIENT" }, startedAt: { gt: stay.dischargedAt!, lt: at } } });
  return { kind: "FOLLOW_UP", free: used < visits };
}

/**
 * Whether this consultation is a first visit or a follow-up, and whether the follow-up is free: so
 * many visits within so many days of the last paid consultation,
 * or of leaving the hospital. All numbers are settings.
 */
export async function followUpOf(
  input: { patientId: string; branchId: string; departmentId: string; doctorId: string | null; at?: Date }, db: Db = getDb(),
): Promise<{ kind: "FIRST" | "FOLLOW_UP"; free: boolean }> {
  const at = input.at ?? new Date();
  const place = { branchId: input.branchId };
  const [days, visits, sameDoctor] = await Promise.all([
    settingOf("billing.followUpDays", place, db), settingOf("billing.followUpVisits", place, db), settingOf("billing.followUpSameDoctor", place, db),
  ]);
  const who = sameDoctor && input.doctorId ? { providerId: input.doctorId } : {};
  const home = await afterDischarge(input, at, place, who, db);
  if (home) return home;
  const before = await db.encounter.findMany({
    where: {
      patientId: input.patientId, branchId: input.branchId, departmentId: input.departmentId, ...who, status: "COMPLETED",
      visit: { type: "OUTPATIENT" }, startedAt: { lt: at },
    },
    select: { id: true, startedAt: true, consultationKind: true }, orderBy: { startedAt: "desc" }, take: 50,
  });
  if (!before.length) return { kind: "FIRST", free: false };
  const paid = before.find((e) => e.consultationKind !== "FOLLOW_UP") ?? before.at(-1)!;
  const used = before.filter((e) => e.consultationKind === "FOLLOW_UP" && e.startedAt > paid.startedAt).length;
  const recent = at.getTime() - paid.startedAt.getTime() <= days * 86_400_000;
  // Long after the last visit it is a new problem, so a first visit again.
  if (!recent) return { kind: "FIRST", free: false };
  return { kind: "FOLLOW_UP", free: used < visits };
}
