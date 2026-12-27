/** Who pays, what packages cover, who may approve how much, and who sends patients. One hospital's own. */
import "server-only";

import type { ApprovalKind, BillHeading, PackageKind, PackageStart, PayerType, Prisma } from "@/generated/prisma/client";
import { code, Invalid, text } from "@/modules/access/errors";
import { requireHospital, type Actor } from "@/modules/access/service";
import { auditedChange } from "@/modules/audit/service";
import { amountOf } from "@/modules/billing/service";
import { D } from "@/modules/billing/money";
import { getDb } from "@/server/db/client";

import { percentOf } from "./admin";

export const PAYER_TYPES: Record<PayerType, string> = { SELF: "Patient pays", INSURANCE: "Insurance", COMPANY: "Company", SCHEME: "Government scheme" };
export const HEADINGS: BillHeading[] = ["ADMISSION", "BED", "CONSULTATION", "CROSS_CONSULTATION", "INVESTIGATION", "SERVICE", "PHARMACY", "CONSUMABLE", "SURGERY", "PACKAGE", "OTHER"];
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);

/** Fails with a message when someone else saved first. */
export const saved = ({ count }: { count: number }) => {
  if (!count) throw new Invalid("Someone else changed this. Reload and try again.");
};

// ───── Payers ─────

export async function listPayers(actor: Actor, hospitalId: string) {
  await requireHospital(actor, "price", "update", hospitalId);
  return getDb().payer.findMany({
    where: { hospitalId }, include: { priceList: { select: { name: true } }, bedType: { select: { name: true } } }, orderBy: [{ isActive: "desc" }, { name: "asc" }],
  });
}

/** For choosing a payer on a patient's record: active payers of the branch's hospital, names only. It grants nothing. */
export async function payersOfBranch(branchId: string) {
  return getDb().payer.findMany({
    where: { isActive: true, type: { not: "SELF" }, hospital: { branches: { some: { id: branchId } } } },
    select: { id: true, name: true, type: true, letterRequired: true }, orderBy: { name: "asc" },
  });
}

export interface PayerInput {
  name: string;
  type: string;
  priceListId: string;
  bedTypeId: string;
  allowsOp: boolean;
  allowsIp: boolean;
  allowsPharmacy: boolean;
  letterRequired: boolean;
  discount: string;
  share: string;
}

async function payerData(hospitalId: string, input: PayerInput) {
  const type = (Object.keys(PAYER_TYPES) as PayerType[]).find((t) => t === input.type);
  if (!type) throw new Invalid("Choose a kind of payer.");
  const db = getDb();
  if (input.priceListId && !(uuid(input.priceListId) && await db.priceList.count({ where: { id: input.priceListId, hospitalId, isActive: true } }))) throw new Invalid("Choose a price list of this hospital.");
  if (input.bedTypeId && !(uuid(input.bedTypeId) && await db.bedType.count({ where: { id: input.bedTypeId, hospitalId } }))) throw new Invalid("Choose a bed type of this hospital.");
  return {
    name: text(input.name, "Name"), type, priceListId: input.priceListId || null, bedTypeId: input.bedTypeId || null,
    allowsOp: input.allowsOp, allowsIp: input.allowsIp, allowsPharmacy: input.allowsPharmacy, letterRequired: input.letterRequired,
    discountPercent: percentOf(input.discount, "Discount"), payerSharePercent: percentOf(input.share, "The payer's share"),
  };
}

export async function createPayer(actor: Actor, hospitalId: string, input: PayerInput & { code: string }) {
  await requireHospital(actor, "price", "create", hospitalId);
  const data = { ...await payerData(hospitalId, input), code: code(input.code), hospitalId, createdById: actor.userId };
  return auditedChange(actor, { action: "payer.created", entityType: "payer" }, (tx) => tx.payer.create({ data }));
}

export async function updatePayer(actor: Actor, id: string, input: PayerInput & { isActive: boolean; version: number }) {
  const row = uuid(id) ? await getDb().payer.findUnique({ where: { id } }) : null;
  if (!row) throw new Invalid("No such payer.");
  await requireHospital(actor, "price", "update", row.hospitalId);
  const data = { ...await payerData(row.hospitalId, input), isActive: input.isActive, version: { increment: 1 }, updatedById: actor.userId };
  return auditedChange(actor, { action: "payer.updated", entityType: "payer" }, async (tx) => {
    saved(await tx.payer.updateMany({ where: { id, version: input.version }, data }));
    return { id };
  });
}

// ───── Packages ─────

export const PACKAGE_KINDS: Record<PackageKind, string> = { TESTS: "Tests", SURGERY: "Surgery or stay" };
export const PACKAGE_STARTS: Record<PackageStart, string> = { ADMISSION: "Admission", SURGERY: "Surgery", DAY_BEFORE_SURGERY: "The day before surgery" };

export async function listPackages(actor: Actor, hospitalId: string) {
  await requireHospital(actor, "price", "update", hospitalId);
  return getDb().package.findMany({
    where: { hospitalId }, orderBy: [{ isActive: "desc" }, { name: "asc" }],
    include: { packageItems: { where: { isActive: true }, include: { service: { select: { code: true, name: true } }, item: { select: { code: true, name: true } } }, orderBy: { createdAt: "asc" } } },
  });
}

export interface PackageInput {
  name: string;
  kind: string;
  days: string;
  countFrom: string;
}

function packageData(input: PackageInput) {
  const kind = (Object.keys(PACKAGE_KINDS) as PackageKind[]).find((k) => k === input.kind);
  const countFrom = (Object.keys(PACKAGE_STARTS) as PackageStart[]).find((k) => k === input.countFrom);
  const days = input.days.trim() ? Number(input.days) : null;
  if (!kind || !countFrom) throw new Invalid("Choose the kind of package and when it starts.");
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) throw new Invalid("Days must be a whole number from 1 to 365.");
  return { name: text(input.name, "Name"), kind, countFrom, days };
}

export async function createPackage(actor: Actor, hospitalId: string, input: PackageInput & { code: string }) {
  await requireHospital(actor, "price", "create", hospitalId);
  const data = { ...packageData(input), hospitalId, code: code(input.code), createdById: actor.userId };
  return auditedChange(actor, { action: "package.created", entityType: "package" }, (tx) => tx.package.create({ data }));
}

async function changeablePackage(actor: Actor, id: string) {
  const row = uuid(id) ? await getDb().package.findUnique({ where: { id } }) : null;
  if (!row) throw new Invalid("No such package.");
  await requireHospital(actor, "price", "update", row.hospitalId);
  return row;
}

export async function updatePackage(actor: Actor, id: string, input: PackageInput & { isActive: boolean; version: number }) {
  await changeablePackage(actor, id);
  const data = { ...packageData(input), isActive: input.isActive, version: { increment: 1 }, updatedById: actor.userId };
  return auditedChange(actor, { action: "package.updated", entityType: "package" }, async (tx) => {
    saved(await tx.package.updateMany({ where: { id, version: input.version }, data }));
    return { id };
  });
}

/** Covers one service or item, named by its code, or everything under a bill heading. */
export async function addPackageItem(actor: Actor, packageId: string, input: { code: string; heading: string; maxQuantity: string; maxAmount: string }) {
  await changeablePackage(actor, packageId);
  const wanted = input.code.trim().toUpperCase();
  const heading = HEADINGS.find((h) => h === input.heading) ?? null;
  if (!!wanted === !!heading) throw new Invalid("Enter a service or item code, or choose a bill heading. Not both.");
  const [service, item] = wanted ? await Promise.all([
    getDb().service.findUnique({ where: { code: wanted }, select: { id: true } }), getDb().item.findUnique({ where: { code: wanted }, select: { id: true } }),
  ]) : [null, null];
  if (wanted && !service && !item) throw new Invalid("No service or item has that code.");
  const quantity = input.maxQuantity.trim() ? Number(input.maxQuantity) : null;
  if (quantity !== null && !(quantity > 0 && quantity <= 1_000_000)) throw new Invalid("The most covered must be more than 0.");
  const thing = service ? { serviceId: service.id } : item ? { itemId: item.id } : { heading };
  if (await getDb().packageItem.count({ where: { packageId, isActive: true, ...thing } })) throw new Invalid("The package already covers that. Remove it first to change its limits.");
  const data: Prisma.PackageItemUncheckedCreateInput = {
    packageId, ...thing, maxQuantity: quantity === null ? null : D(quantity).toDecimalPlaces(3), maxAmount: input.maxAmount.trim() ? amountOf(input.maxAmount, "The most paid") : null, createdById: actor.userId,
  };
  return auditedChange(actor, { action: "package.item_added", entityType: "package_item" }, (tx) => tx.packageItem.create({ data }));
}

export async function removePackageItem(actor: Actor, id: string) {
  const row = uuid(id) ? await getDb().packageItem.findUnique({ where: { id }, select: { packageId: true } }) : null;
  if (!row) throw new Invalid("No such entry.");
  await changeablePackage(actor, row.packageId);
  return auditedChange(actor, { action: "package.item_removed", entityType: "package_item" }, (tx) => tx.packageItem.update({ where: { id }, data: { isActive: false } }));
}

// ───── Approval limits ─────

export const APPROVAL_KINDS: Record<ApprovalKind, string> = {
  CONCESSION: "Concession", DUE: "Leaving with dues", REFUND: "Refund", CANCELLATION: "Cancelling a bill", CREDIT_LIMIT: "Credit limit", DISCHARGE_OVERRIDE: "Discharge with an unsettled bill",
};

/** For each role that may approve, the limit of each kind. No row, or a row of zeros, means it may not. */
export async function listLimits(actor: Actor, hospitalId: string) {
  await requireHospital(actor, "setting", "read", hospitalId);
  const [roles, limits] = await Promise.all([
    getDb().role.findMany({ where: { isActive: true, rolePermissions: { some: { permission: { resource: "approval", action: "approve" } } } }, select: { code: true, name: true }, orderBy: { name: "asc" } }),
    getDb().approvalLimit.findMany({ where: { hospitalId } }),
  ]);
  return roles.map((role) => ({ ...role, limits: (Object.keys(APPROVAL_KINDS) as ApprovalKind[]).map((kind) => {
    const row = limits.find((l) => l.roleCode === role.code && l.kind === kind);
    const refused = !row || (row.maxAmount?.isZero() && row.maxPercent?.isZero());
    return { kind, mode: refused ? "none" as const : row.maxAmount || row.maxPercent ? "limit" as const : "any" as const, maxAmount: refused ? null : row.maxAmount, maxPercent: refused ? null : row.maxPercent };
  }) }));
}

export async function saveLimit(actor: Actor, input: { hospitalId: string; roleCode: string; kind: string; mode: string; maxAmount: string; maxPercent: string }) {
  await requireHospital(actor, "setting", "update", input.hospitalId);
  const kind = (Object.keys(APPROVAL_KINDS) as ApprovalKind[]).find((k) => k === input.kind);
  if (!kind || !(await getDb().role.count({ where: { code: input.roleCode, rolePermissions: { some: { permission: { resource: "approval", action: "approve" } } } } }))) throw new Invalid("Choose a role that may approve.");
  const limited = input.mode === "limit";
  if (!limited && input.mode !== "any" && input.mode !== "none") throw new Invalid("Choose what the role may approve.");
  if (limited && !input.maxAmount.trim() && !input.maxPercent.trim()) throw new Invalid("Enter the highest amount or percentage.");
  if (input.maxPercent.trim() && limited && kind !== "CONCESSION") throw new Invalid("Only a concession has a percentage. Enter an amount.");
  const data = {
    maxAmount: input.mode === "none" ? D(0) : limited && input.maxAmount.trim() ? amountOf(input.maxAmount, "Highest amount") : null,
    maxPercent: input.mode === "none" ? D(0) : limited && input.maxPercent.trim() ? percentOf(input.maxPercent, "Highest percentage") : null,
  };
  const key = { hospitalId: input.hospitalId, roleCode: input.roleCode, kind };
  return auditedChange(actor, { action: "approval_limit.changed", entityType: "approval_limit", fields: [input.roleCode, kind] }, (tx) => tx.approvalLimit.upsert({
    where: { hospitalId_roleCode_kind: key }, update: { ...data, version: { increment: 1 }, updatedById: actor.userId }, create: { ...key, ...data, createdById: actor.userId },
  }));
}

// ───── Referrers ─────

export async function listReferrers(actor: Actor, hospitalId: string, q = "") {
  await requireHospital(actor, "organisation", "create", hospitalId);
  const name = q.trim().slice(0, 80);
  return getDb().referrer.findMany({ where: { hospitalId, ...(name ? { name: { contains: name, mode: "insensitive" } } : {}) }, orderBy: [{ isActive: "desc" }, { name: "asc" }], take: 50 });
}

export interface ReferrerInput {
  name: string;
  kind: string;
  phone: string;
  address: string;
}

const referrerData = (input: ReferrerInput) => ({
  name: text(input.name, "Name"), kind: input.kind === "HOSPITAL" ? "HOSPITAL" : "DOCTOR",
  phone: input.phone.trim().slice(0, 20) || null, address: input.address.trim().slice(0, 200) || null,
});

export async function createReferrer(actor: Actor, hospitalId: string, input: ReferrerInput) {
  await requireHospital(actor, "organisation", "create", hospitalId);
  const data = { ...referrerData(input), hospitalId, createdById: actor.userId };
  if (await getDb().referrer.count({ where: { hospitalId, name: { equals: data.name, mode: "insensitive" }, isActive: true } })) throw new Invalid("That name is already on the list.");
  return auditedChange(actor, { action: "referrer.created", entityType: "referrer" }, (tx) => tx.referrer.create({ data }));
}

export async function updateReferrer(actor: Actor, id: string, input: ReferrerInput & { isActive: boolean; version: number }) {
  const row = uuid(id) ? await getDb().referrer.findUnique({ where: { id } }) : null;
  if (!row) throw new Invalid("No such entry.");
  await requireHospital(actor, "organisation", "update", row.hospitalId);
  return auditedChange(actor, { action: "referrer.updated", entityType: "referrer" }, async (tx) => {
    saved(await tx.referrer.updateMany({ where: { id, version: input.version }, data: { ...referrerData(input), isActive: input.isActive, version: { increment: 1 }, updatedById: actor.userId } }));
    return { id };
  });
}
