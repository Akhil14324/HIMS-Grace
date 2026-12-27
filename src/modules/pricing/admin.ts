/**
 * Price lists, prices and doctors' fees, for the people who set them. A change never edits a price:
 * it ends one period and starts another, so old bills and the history stay true.
 */
import "server-only";

import type { ConsultationKind, Prisma } from "@/generated/prisma/client";
import { code, Invalid, text } from "@/modules/access/errors";
import { requireHospital, type Actor } from "@/modules/access/service";
import { auditedChange, recordAudit } from "@/modules/audit/service";
import { amountOf } from "@/modules/billing/service";
import { D, paise, type Amount } from "@/modules/billing/money";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

import { startingFrom } from "../settings/from";
import { isEmpty, nowAndNext, planChange } from "./timeline";

type Tx = Prisma.TransactionClient;
export const PRICE_PAGE = 50;
export const FEE_KINDS: ConsultationKind[] = ["FIRST", "FOLLOW_UP", "EMERGENCY", "INPATIENT", "CROSS"];
export const FEE_LABEL: Record<ConsultationKind, string> = {
  FIRST: "First visit", FOLLOW_UP: "Follow-up", EMERGENCY: "Emergency", INPATIENT: "In-patient visit", CROSS: "Second opinion",
};
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);

// ───── Price lists ─────

export async function listPriceLists(actor: Actor, hospitalId: string) {
  await requireHospital(actor, "price", "update", hospitalId);
  return getDb().priceList.findMany({
    where: { hospitalId }, select: { id: true, code: true, name: true, isStandard: true, isActive: true, payers: { where: { isActive: true }, select: { name: true } } },
    orderBy: [{ isStandard: "desc" }, { name: "asc" }],
  });
}

/** The list, and the hospital it belongs to, once the caller may change it. */
export async function changeableList(actor: Actor, id: string) {
  const list = uuid(id) ? await getDb().priceList.findUnique({ where: { id } }) : null;
  if (!list) throw new Invalid("Choose a price list.");
  return { list, hospital: await requireHospital(actor, "price", "update", list.hospitalId) };
}

export async function createPriceList(actor: Actor, input: { hospitalId: string; code: string; name: string }) {
  await requireHospital(actor, "price", "create", input.hospitalId);
  const data = { hospitalId: input.hospitalId, code: code(input.code), name: text(input.name, "Name"), createdById: actor.userId };
  return auditedChange(actor, { action: "price_list.created", entityType: "price_list" }, (tx) => tx.priceList.create({ data }));
}

export async function updatePriceList(actor: Actor, id: string, input: { name: string; isActive: boolean }) {
  const { list } = await changeableList(actor, id);
  if (list.isStandard && !input.isActive) throw new Invalid("The standard list is used when no other applies, so it stays on.");
  if (!input.isActive && await getDb().payer.count({ where: { priceListId: id, isActive: true } })) {
    throw new Invalid("A payer still uses this list. Give the payer another list first.");
  }
  return auditedChange(actor, { action: "price_list.updated", entityType: "price_list", fields: ["name", "isActive"] }, (tx) =>
    tx.priceList.update({ where: { id }, data: { name: text(input.name, "Name"), isActive: input.isActive, version: { increment: 1 }, updatedById: actor.userId } }));
}

// ───── Prices ─────

export interface PriceFilter {
  listId: string;
  branchId?: string;
  packages?: boolean;
  q?: string;
  /** Only services with no price here. */
  missing?: boolean;
  page?: number;
}

const during = (at: Date) => ({ effectiveFrom: { lte: at }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }] });

async function branchOf(hospital: { branches: { id: string }[] }, branchId?: string) {
  if (branchId && !hospital.branches.some((b) => b.id === branchId)) throw new Invalid("That branch is not in this hospital.");
  return branchId || null;
}

/** One page of services or packages with the price in force and the next one planned. */
export async function browsePrices(actor: Actor, filter: PriceFilter) {
  const { list, hospital } = await changeableList(actor, filter.listId);
  const branchId = await branchOf(hospital, filter.branchId);
  const db = getDb();
  const now = new Date();
  const q = filter.q?.trim().slice(0, 80) ?? "";
  const place = { priceListId: list.id, branchId };
  const where = {
    isActive: true,
    ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" as const } }, { code: { contains: q, mode: "insensitive" as const } }] } : {}),
    ...(filter.missing ? { prices: { none: { AND: [place, during(now)] } } } : {}),
  };
  const page = Math.max(1, Math.trunc(filter.page ?? 1) || 1);
  const range = { skip: (page - 1) * PRICE_PAGE, take: PRICE_PAGE };
  const [total, things] = await Promise.all(filter.packages
    ? [db.package.count({ where: { ...where, hospitalId: hospital.id } }), db.package.findMany({ where: { ...where, hospitalId: hospital.id }, select: { id: true, code: true, name: true }, orderBy: { code: "asc" }, ...range })]
    : [db.service.count({ where }), db.service.findMany({ where, select: { id: true, code: true, name: true }, orderBy: { code: "asc" }, ...range })]);
  const ids = things.map((t) => t.id);
  const rows = await db.price.findMany({
    where: { ...place, ...(filter.packages ? { packageId: { in: ids } } : { serviceId: { in: ids } }), OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }] },
  });
  return {
    list, hospital, page, total, pages: Math.max(1, Math.ceil(total / PRICE_PAGE)),
    rows: things.map((t) => ({ ...t, ...nowAndNext(rows.filter((r) => (r.serviceId ?? r.packageId) === t.id), now) })),
  };
}

export async function priceHistory(actor: Actor, listId: string, thingId: string) {
  await changeableList(actor, listId);
  if (!uuid(thingId)) return [];
  const rows = await getDb().price.findMany({
    where: { priceListId: listId, OR: [{ serviceId: thingId }, { packageId: thingId }] },
    include: { branch: { select: { name: true } }, service: { select: { name: true } }, package: { select: { name: true } } }, orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }], take: 50,
  });
  const by = new Map((await getDb().user.findMany({ where: { id: { in: rows.flatMap((r) => r.createdById ?? []) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return rows.map((r) => ({ ...r, withdrawn: isEmpty(r), by: r.createdById ? by.get(r.createdById) ?? null : null }));
}

export interface PriceChange {
  serviceId?: string | null;
  packageId?: string | null;
  branchId: string | null;
  amount: Amount;
}

/**
 * Sets many prices of one list from one moment, inside the caller's transaction. Those already right
 * are left alone. Returns how many changed. The list is locked, so two people take turns.
 */
export async function applyPrices(tx: Tx, actorId: string, listId: string, changes: PriceChange[], from?: Date): Promise<number> {
  await lock(tx, `prices:${listId}`);
  const at = from ?? new Date();
  const keyOf = (c: { serviceId?: string | null; packageId?: string | null; branchId: string | null }) => `${c.serviceId ?? c.packageId}:${c.branchId ?? ""}`;
  const existing = await tx.price.findMany({ where: { AND: [
    { priceListId: listId }, { OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }] },
    { OR: [{ serviceId: { in: changes.flatMap((c) => c.serviceId ?? []) } }, { packageId: { in: changes.flatMap((c) => c.packageId ?? []) } }] },
  ] } });
  const rows = Map.groupBy(existing, keyOf);
  const ended: string[] = [];
  const added: Prisma.PriceCreateManyInput[] = [];
  for (const c of changes) {
    const { current, until } = planChange(rows.get(keyOf(c)) ?? [], at);
    if (current?.amount.eq(c.amount)) continue;
    if (current) ended.push(current.id);
    added.push({ priceListId: listId, serviceId: c.serviceId, packageId: c.packageId, branchId: c.branchId, amount: c.amount, effectiveFrom: at, effectiveTo: until, createdById: actorId });
  }
  if (ended.length) await tx.price.updateMany({ where: { id: { in: ended } }, data: { effectiveTo: at } });
  if (added.length) await tx.price.createMany({ data: added });
  return added.length;
}

const auditPrices = (tx: Tx, actor: Actor, action: string, listId: string, branchId: string | null, metadata: Prisma.InputJsonValue) => recordAudit({
  action, outcome: "SUCCESS", entityType: "price_list", entityId: listId, branchId, actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, metadata,
}, tx);

export async function setPrice(actor: Actor, input: { listId: string; branchId: string; thingId: string; amount: string; from: string }) {
  const { list, hospital } = await changeableList(actor, input.listId);
  const branchId = await branchOf(hospital, input.branchId);
  const amount = amountOf(text(input.amount, "Price", 20), "Price");
  const from = startingFrom(input.from, hospital.timezone);
  if (!uuid(input.thingId)) throw new Invalid("Choose a service or package.");
  const [service, pack] = await Promise.all([
    getDb().service.findUnique({ where: { id: input.thingId }, select: { id: true } }),
    getDb().package.findFirst({ where: { id: input.thingId, hospitalId: hospital.id }, select: { id: true } }),
  ]);
  if (!service && !pack) throw new Invalid("Choose a service or package.");
  await getDb().$transaction(async (tx) => {
    if (!(await applyPrices(tx, actor.userId, list.id, [{ serviceId: service?.id, packageId: pack?.id, branchId, amount }], from))) throw new Invalid("That is already the price.");
    await auditPrices(tx, actor, "price.changed", list.id, branchId, { ...(service ? { serviceId: service.id } : { packageId: pack!.id }), later: !!from });
  });
}

/** Stops the price in force, or takes back one still to come. The history keeps both. */
export async function endPrice(actor: Actor, priceId: string) {
  const row = uuid(priceId) ? await getDb().price.findUnique({ where: { id: priceId } }) : null;
  if (!row) throw new Invalid("No such price.");
  await changeableList(actor, row.priceListId);
  await getDb().$transaction(async (tx) => {
    await lock(tx, `prices:${row.priceListId}`);
    const at = new Date();
    const price = await tx.price.findUniqueOrThrow({ where: { id: priceId } });
    if (price.effectiveTo && price.effectiveTo <= at || isEmpty(price)) throw new Invalid("That price has already ended.");
    const planned = price.effectiveFrom > at;
    await tx.price.update({ where: { id: priceId }, data: { effectiveTo: planned ? price.effectiveFrom : at } });
    // The price before the withdrawn one carries on in its place.
    if (planned) {
      await tx.price.updateMany({
        where: { priceListId: price.priceListId, serviceId: price.serviceId, packageId: price.packageId, branchId: price.branchId, effectiveTo: price.effectiveFrom, effectiveFrom: { lt: price.effectiveFrom } },
        data: { effectiveTo: price.effectiveTo },
      });
    }
    await auditPrices(tx, actor, planned ? "price.withdrawn" : "price.ended", price.priceListId, price.branchId, { priceId });
  });
}

/** Copies today's prices of one list to another, or to itself, each changed by a percentage. */
export async function copyPrices(actor: Actor, input: { sourceId: string; targetId: string; percent: string; from: string; rounded: boolean }) {
  const { list: source, hospital } = await changeableList(actor, input.sourceId);
  const { list: target } = await changeableList(actor, input.targetId);
  if (source.hospitalId !== target.hospitalId) throw new Invalid("Both lists must be of the same hospital.");
  const percent = Number(input.percent.trim() || "0");
  if (!Number.isFinite(percent) || percent <= -100 || percent > 1000) throw new Invalid("Enter a percentage from -99 to 1000. For less, use a minus sign.");
  if (source.id === target.id && !percent) throw new Invalid("Choose a different list, or a percentage.");
  const from = startingFrom(input.from, hospital.timezone);
  return getDb().$transaction(async (tx) => {
    const rows = await tx.price.findMany({ where: { priceListId: source.id, ...during(new Date()) } });
    const factor = D(percent).div(100).plus(1);
    const changes = rows.map((r) => ({ serviceId: r.serviceId, packageId: r.packageId, branchId: r.branchId, amount: input.rounded ? paise(r.amount.times(factor).toDecimalPlaces(0)) : paise(r.amount.times(factor)) }));
    const changed = await applyPrices(tx, actor.userId, target.id, changes, from);
    await auditPrices(tx, actor, "price_list.copied", target.id, null, { sourceId: source.id, percent, prices: changed });
    return changed;
  }, { timeout: 30_000 });
}

// ───── Doctors' fees ─────

/** Doctors who hold, or are waiting for, the role at a branch. */
const doctorsAt = (branchId: string): Prisma.UserWhereInput => ({ status: "ACTIVE", userRoles: { some: { branchId, revokedAt: null, role: { code: "DOCTOR" } } } });

export async function browseFees(actor: Actor, input: { listId: string; branchId: string; q?: string; page?: number }) {
  const { list, hospital } = await changeableList(actor, input.listId);
  const branchId = await branchOf(hospital, input.branchId);
  if (!branchId) throw new Invalid("Choose a branch.");
  const q = input.q?.trim().slice(0, 80) ?? "";
  const page = Math.max(1, Math.trunc(input.page ?? 1) || 1);
  const where: Prisma.UserWhereInput = { AND: [doctorsAt(branchId), q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { employeeId: { contains: q, mode: "insensitive" } }] } : {}] };
  const [total, doctors] = await Promise.all([
    getDb().user.count({ where }),
    getDb().user.findMany({ where, select: { id: true, name: true, employeeId: true }, orderBy: { name: "asc" }, skip: (page - 1) * PRICE_PAGE, take: PRICE_PAGE }),
  ]);
  const now = new Date();
  const fees = await getDb().doctorFee.findMany({
    where: { doctorId: { in: doctors.map((d) => d.id) }, branchId, priceListId: list.id, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }] },
  });
  return {
    page, total, pages: Math.max(1, Math.ceil(total / PRICE_PAGE)),
    rows: doctors.map((d) => ({ ...d, fees: FEE_KINDS.map((kind) => ({ kind, ...nowAndNext(fees.filter((f) => f.doctorId === d.id && f.kind === kind), now) })) })),
  };
}

export async function feeHistory(actor: Actor, input: { listId: string; branchId: string; doctorId: string }) {
  const { hospital } = await changeableList(actor, input.listId);
  const branchId = await branchOf(hospital, input.branchId);
  if (!branchId || !uuid(input.doctorId)) return [];
  const rows = await getDb().doctorFee.findMany({ where: { doctorId: input.doctorId, branchId, priceListId: input.listId }, orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }], take: 50 });
  return rows.map((r) => ({ ...r, withdrawn: isEmpty(r) }));
}

export interface FeeChange {
  doctorId: string;
  kind: ConsultationKind;
  amount: Amount;
  sharePercent: Amount;
}

export async function applyFees(tx: Tx, actorId: string, listId: string, branchId: string, changes: FeeChange[], from?: Date): Promise<number> {
  await lock(tx, `prices:${listId}`);
  const at = from ?? new Date();
  const existing = Map.groupBy(await tx.doctorFee.findMany({
    where: { priceListId: listId, branchId, doctorId: { in: changes.map((c) => c.doctorId) }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }] },
  }), (r) => `${r.doctorId}:${r.kind}`);
  const ended: string[] = [];
  const added: Prisma.DoctorFeeCreateManyInput[] = [];
  for (const c of changes) {
    const { current, until } = planChange(existing.get(`${c.doctorId}:${c.kind}`) ?? [], at);
    if (current?.amount.eq(c.amount) && current.sharePercent.eq(c.sharePercent)) continue;
    if (current) ended.push(current.id);
    added.push({ ...c, branchId, priceListId: listId, effectiveFrom: at, effectiveTo: until, createdById: actorId });
  }
  if (ended.length) await tx.doctorFee.updateMany({ where: { id: { in: ended } }, data: { effectiveTo: at } });
  if (added.length) await tx.doctorFee.createMany({ data: added });
  return added.length;
}

export function percentOf(value: string, label: string): Amount {
  const n = Number(value.trim() || "0");
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new Invalid(`${label} must be from 0 to 100.`);
  return D(n).toDecimalPlaces(2);
}

/** All of one doctor's fees at a branch. An empty box is left as it is. */
export async function setFees(actor: Actor, input: { listId: string; branchId: string; doctorId: string; from: string; fees: { kind: string; amount: string; share: string }[] }) {
  const { list, hospital } = await changeableList(actor, input.listId);
  const branchId = await branchOf(hospital, input.branchId);
  if (!branchId) throw new Invalid("Choose a branch.");
  if (!uuid(input.doctorId) || !(await getDb().user.count({ where: { AND: [{ id: input.doctorId }, doctorsAt(branchId)] } }))) throw new Invalid("That doctor does not work at this branch.");
  const changes = input.fees.filter((f) => f.amount.trim()).map((f): FeeChange => {
    const kind = FEE_KINDS.find((k) => k === f.kind);
    if (!kind) throw new Invalid("Choose a kind of visit.");
    return { doctorId: input.doctorId, kind, amount: amountOf(f.amount, `${FEE_LABEL[kind]} fee`), sharePercent: percentOf(f.share, `${FEE_LABEL[kind]} share`) };
  });
  const from = startingFrom(input.from, hospital.timezone);
  await getDb().$transaction(async (tx) => {
    const changed = await applyFees(tx, actor.userId, list.id, branchId, changes, from);
    if (!changed) throw new Invalid("Nothing was changed.");
    await auditPrices(tx, actor, "doctor_fee.changed", list.id, branchId, { doctorId: input.doctorId, fees: changed, later: !!from });
  });
}
