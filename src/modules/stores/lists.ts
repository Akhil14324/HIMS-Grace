/** Items, their categories, and vendors. */
import "server-only";

import type { DrugSchedule, Prisma } from "@/generated/prisma/client";
import { code, Invalid, text } from "@/modules/access/errors";
import { grantsFor } from "@/modules/access/policy";
import { authorize, type Actor } from "@/modules/access/service";
import { auditedChange } from "@/modules/audit/service";
import { getDb } from "@/server/db/client";

import { isId, PAGE, pageOf, quantityOf, requireLists, requireStore } from "./access";
import { ITEM_FLAGS, itemText, SCHEDULES, today, type ItemFlag } from "./policy";

export interface ItemInput {
  code: string; name: string; genericName: string; categoryId: string; form: string; strength: string; unit: string; packSize: string; hsn: string;
  taxPercent: string; minimumQuantity: string; manufacturer: string; schedule: string; defaultRoute: string; defaultDoseUnit: string; flags: ItemFlag[];
}

const optional = (value: string, max = 120) => value.trim().slice(0, max) || null;

export async function saveItem(actor: Actor, id: string | null, input: ItemInput, change: { version?: number; isActive?: boolean } = {}) {
  await requireLists(actor);
  const packSize = Number(input.packSize || 1);
  if (!Number.isInteger(packSize) || packSize < 1 || packSize > 100_000) throw new Invalid("Pack size must be a whole number from 1.");
  const taxPercent = quantityOf(input.taxPercent || 0, "Tax", true);
  if (taxPercent.gt(100) || taxPercent.decimalPlaces() > 2) throw new Invalid("Tax must be a percentage from 0 to 100.");
  const schedule = SCHEDULES.find((s) => s === input.schedule);
  if (!schedule) throw new Invalid("Choose the schedule.");
  if (input.categoryId && !(isId(input.categoryId) && await getDb().itemCategory.findUnique({ where: { id: input.categoryId } }))) throw new Invalid("Choose a category from the list.");
  const data = {
    code: code(input.code), name: text(input.name, "Name"), genericName: optional(input.genericName)?.toLowerCase() ?? null, categoryId: input.categoryId || null,
    form: optional(input.form, 40), strength: optional(input.strength, 40), unit: text(input.unit, "Unit", 20).toLowerCase(), packSize, hsn: optional(input.hsn, 12),
    taxPercent, minimumQuantity: quantityOf(input.minimumQuantity || 0, "Minimum", true), manufacturer: optional(input.manufacturer), schedule: schedule as DrugSchedule,
    defaultRoute: optional(input.defaultRoute, 40), defaultDoseUnit: optional(input.defaultDoseUnit, 20),
    ...(Object.fromEntries(ITEM_FLAGS.map(([flag]) => [flag, input.flags.includes(flag)])) as Record<ItemFlag, boolean>),
  };
  if (!id) return auditedChange(actor, { action: "item.created", entityType: "item" }, (tx) => tx.item.create({ data: { ...data, createdById: actor.userId } }));
  const before = isId(id) ? await getDb().item.findUnique({ where: { id }, include: { itemBatches: { take: 1, select: { id: true } } } }) : null;
  if (!before) throw new Invalid("No such item.");
  if (before.itemBatches.length && before.unit !== data.unit) throw new Invalid("The unit cannot change once there are batches: every quantity is counted in it.");
  const next = { ...data, isActive: change.isActive ?? before.isActive };
  const fields = (Object.keys(next) as (keyof typeof next)[]).filter((k) => String(before[k] ?? "") !== String(next[k] ?? ""));
  return auditedChange(actor, { action: "item.changed", entityType: "item", fields }, async (tx) => {
    const { count } = await tx.item.updateMany({ where: { id, version: change.version }, data: { ...next, updatedById: actor.userId, version: { increment: 1 } } });
    if (!count) throw new Invalid("Someone else changed this item. Reload and try again.");
    return { id };
  });
}

export async function addCategory(actor: Actor, name: string) {
  await requireLists(actor);
  return auditedChange(actor, { action: "item_category.created", entityType: "item_category" }, (tx) => tx.itemCategory.create({ data: { name: text(name, "Name", 60), createdById: actor.userId } }));
}

export async function changeCategory(actor: Actor, id: string, input: { name: string; isActive: boolean; version: number }) {
  await requireLists(actor);
  return auditedChange(actor, { action: "item_category.changed", entityType: "item_category", fields: ["name", "isActive"] }, async (tx) => {
    const { count } = await tx.itemCategory.updateMany({ where: { id, version: input.version }, data: { name: text(input.name, "Name", 60), isActive: input.isActive, updatedById: actor.userId, version: { increment: 1 } } });
    if (!count) throw new Invalid("Someone else changed this. Reload and try again.");
    return { id };
  });
}

export async function listCategories(actor: Actor) {
  await authorize(actor, "stock", "read");
  return getDb().itemCategory.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { items: true } } } });
}

export async function listItems(actor: Actor, filter: { categoryId?: string; off?: boolean; page?: unknown }) {
  await authorize(actor, "stock", "read");
  const page = pageOf(filter.page);
  const where: Prisma.ItemWhereInput = { isActive: !filter.off, categoryId: isId(filter.categoryId) ? filter.categoryId : undefined };
  const [total, rows] = await Promise.all([
    getDb().item.count({ where }),
    getDb().item.findMany({ where, include: { category: { select: { name: true } } }, orderBy: [{ name: "asc" }, { id: "asc" }], skip: (page - 1) * PAGE, take: PAGE }),
  ]);
  return { rows, page, pages: Math.max(1, Math.ceil(total / PAGE)), total };
}

export async function getItem(actor: Actor, id: string) {
  await authorize(actor, "stock", "read");
  return isId(id) ? getDb().item.findUnique({ where: { id }, include: { category: { select: { name: true } } } }) : null;
}

export interface ItemHit {
  id: string; code: string; name: string; unit: string; detail: string; taxPercent: number; price: number | null; mrp: number | null;
  /** In the named store, usable. */
  available: number | null;
}

/** For choosing an item while typing. With a store: what it holds. */
export async function searchItems(actor: Actor, typed: string, options: { storeId?: string; sellable?: boolean; inactive?: boolean } = {}): Promise<ItemHit[]> {
  await authorize(actor, "stock", "read");
  const words = typed.trim().slice(0, 60).split(/\s+/).filter(Boolean);
  if (words.join("").length < 2) return [];
  const has = (field: "name" | "genericName" | "code", word: string) => ({ [field]: { contains: word, mode: "insensitive" as const } });
  const items = await getDb().item.findMany({
    where: { ...(options.inactive ? {} : { isActive: true }), ...(options.sellable ? { isSellable: true } : {}), AND: words.map((w) => ({ OR: [has("name", w), has("genericName", w), has("code", w)] })) },
    orderBy: { name: "asc" }, take: 15,
  });
  if (!items.length) return [];
  const ids = items.map((i) => i.id);
  const store = options.storeId ? await requireStore(actor, options.storeId, "read") : null;
  const [balances, last] = await Promise.all([
    store ? getDb().$queryRaw<{ itemId: string; quantity: Prisma.Decimal }[]>`
      SELECT b."itemId", sum(s."quantity") AS quantity FROM stock_balance s JOIN item_batch b ON b."id" = s."batchId"
      WHERE s."storeId" = ${store.id}::uuid AND b."itemId" = ANY(${ids}::uuid[]) AND b."recalledAt" IS NULL AND (b."expiry" IS NULL OR b."expiry" >= ${today()}::date)
      GROUP BY b."itemId"` : [],
    getDb().$queryRaw<{ itemId: string; price: Prisma.Decimal; mrp: Prisma.Decimal }[]>`
      SELECT DISTINCT ON (l."itemId") l."itemId", l."price", l."mrp" FROM goods_receipt_line l JOIN goods_receipt r ON r."id" = l."receiptId" JOIN store s ON s."id" = r."storeId" JOIN branch n ON n."id" = s."branchId"
      WHERE l."itemId" = ANY(${ids}::uuid[]) AND r."cancelledAt" IS NULL AND (${grantsFor(actor.grants, "stock", "read").some((g) => g.scope === "INSTALLATION")} OR s."branchId" = ANY(${grantsFor(actor.grants, "stock", "create").flatMap((g) => (g.branchId ? [g.branchId] : []))}::uuid[]))
      ORDER BY l."itemId", r."createdAt" DESC`,
  ]);
  return items.map((i) => {
    const bought = last.find((l) => l.itemId === i.id);
    return {
      id: i.id, code: i.code, name: itemText(i), unit: i.unit, detail: [i.genericName, i.form, i.manufacturer].filter(Boolean).join(" · "), taxPercent: Number(i.taxPercent),
      price: bought ? Number(bought.price) : null, mrp: bought ? Number(bought.mrp) : null,
      available: store ? Number(balances.find((b) => b.itemId === i.id)?.quantity ?? 0) : null,
    };
  });
}

// ───── Vendors ─────

export interface VendorInput { name: string; gstin: string; drugLicence: string; phone: string; paymentDays: string }

async function hospitalsOf(actor: Actor): Promise<string[]> {
  const grants = [...grantsFor(actor.grants, "stock", "read"), ...grantsFor(actor.grants, "catalogue", "update")];
  const rows = await getDb().branch.findMany({
    where: grants.some((g) => g.scope === "INSTALLATION") ? {} : { OR: [{ hospitalId: { in: grants.flatMap((g) => (g.hospitalId ? [g.hospitalId] : [])) } }, { id: { in: grants.flatMap((g) => (g.branchId ? [g.branchId] : [])) } }] },
    select: { hospitalId: true }, distinct: ["hospitalId"],
  });
  return rows.map((r) => r.hospitalId);
}

export async function listVendors(actor: Actor, options: { hospitalId?: string; all?: boolean } = {}) {
  await authorize(actor, "stock", "read");
  const mine = await hospitalsOf(actor);
  return getDb().vendor.findMany({ where: { hospitalId: { in: options.hospitalId ? mine.filter((h) => h === options.hospitalId) : mine }, ...(options.all ? {} : { isActive: true }) }, orderBy: { name: "asc" }, take: 500 });
}

export async function saveVendor(actor: Actor, id: string | null, hospitalId: string, input: VendorInput, change: { version?: number; isActive?: boolean } = {}) {
  await requireLists(actor);
  const row = id && isId(id) ? await getDb().vendor.findUnique({ where: { id } }) : null;
  if (id && !row) throw new Invalid("No such vendor.");
  const hospital = row?.hospitalId ?? hospitalId;
  if (!(await hospitalsOf(actor)).includes(hospital)) throw new Invalid("Choose your own hospital.");
  const gstin = input.gstin.trim().toUpperCase() || null;
  if (gstin && !/^\d{2}[A-Z0-9]{13}$/.test(gstin)) throw new Invalid("A GST number has 15 letters and digits and starts with the state's two digits.");
  const days = input.paymentDays.trim() ? Number(input.paymentDays) : null;
  if (days !== null && (!Number.isInteger(days) || days < 0 || days > 365)) throw new Invalid("Payment days must be a whole number up to 365.");
  const data = { name: text(input.name, "Name"), gstin, drugLicence: optional(input.drugLicence, 60), phone: optional(input.phone, 20), paymentDays: days };
  if (!row) return auditedChange(actor, { action: "vendor.created", entityType: "vendor" }, (tx) => tx.vendor.create({ data: { ...data, hospitalId: hospital, createdById: actor.userId } }));
  return auditedChange(actor, { action: "vendor.changed", entityType: "vendor", fields: Object.keys(data) }, async (tx) => {
    const { count } = await tx.vendor.updateMany({ where: { id: row.id, version: change.version }, data: { ...data, isActive: change.isActive ?? row.isActive, updatedById: actor.userId, version: { increment: 1 } } });
    if (!count) throw new Invalid("Someone else changed this vendor. Reload and try again.");
    return { id: row.id };
  });
}

/** An active vendor of the hospital, or a refusal. */
export async function vendorOf(hospitalId: string, vendorId: string) {
  const vendor = isId(vendorId) ? await getDb().vendor.findFirst({ where: { id: vendorId, hospitalId, isActive: true } }) : null;
  if (!vendor) throw new Invalid("Choose a vendor of this hospital.");
  return vendor;
}

