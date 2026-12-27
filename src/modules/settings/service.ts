/** Reads the value in force and records a new one. Values are never edited: a change adds a row. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";
import { requirePermission, type Actor } from "@/modules/access/service";
import { auditedChange } from "@/modules/audit/service";
import { getDb } from "@/server/db/client";

import { parseSetting, SETTINGS, type SettingDefinition, type SettingKey, type SettingValue } from "./catalogue";

export interface SettingPlace {
  hospitalId?: string | null;
  branchId?: string | null;
}

/** A branch's own value, else its hospital's, else the installation's, else the starting value. */
export async function settingOf<K extends SettingKey>(
  key: K, place: SettingPlace, db: Prisma.TransactionClient = getDb(), at = new Date(),
): Promise<SettingValue<K>> {
  let { hospitalId } = place;
  if (place.branchId && !hospitalId) {
    hospitalId = (await db.branch.findUnique({ where: { id: place.branchId }, select: { hospitalId: true } }))?.hospitalId;
  }
  const rows = await db.setting.findMany({
    where: { key, effectiveFrom: { lte: at }, OR: [
      { hospitalId: null, branchId: null },
      ...(hospitalId ? [{ hospitalId, branchId: null }] : []),
      ...(place.branchId ? [{ branchId: place.branchId }] : []),
    ] },
    orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
  });
  const row = rows.find((r) => r.branchId) ?? rows.find((r) => r.hospitalId) ?? rows[0];
  return (row ? row.value : SETTINGS[key].default) as SettingValue<K>;
}

export interface SettingView {
  key: SettingKey;
  definition: SettingDefinition;
  value: unknown;
  origin: "branch" | "hospital" | "installation" | "default";
  changedAt: Date | null;
  changedBy: string | null;
  /** A change already saved for a later date, at this place. */
  next: { value: unknown; from: Date } | null;
}

/** The place and its permission. Without one it is the whole installation, for installation-wide roles only. */
async function placeOf(actor: Actor, place: SettingPlace, action: "read" | "update") {
  const branch = place.branchId
    ? await getDb().branch.findUnique({ where: { id: place.branchId }, select: { id: true, hospitalId: true } }) : null;
  if (place.branchId && !branch) throw new Invalid("No such branch.");
  const hospitalId = branch?.hospitalId ?? place.hospitalId ?? null;
  await requirePermission(actor, "setting", action, { hospitalId: hospitalId ?? undefined });
  return { hospitalId, branchId: branch?.id ?? null };
}

const names = async (ids: (string | null)[]) => new Map((await getDb().user.findMany({
  where: { id: { in: ids.filter((id): id is string => !!id) } }, select: { id: true, name: true },
})).map((u) => [u.id, u.name]));

/** Everything that may be set at one place: the value in force there, where it comes from and who set it. */
export async function settingsAt(actor: Actor, asked: SettingPlace): Promise<SettingView[]> {
  const place = await placeOf(actor, asked, "read");
  const level = place.branchId ? ["branch"] : place.hospitalId ? ["branch", "hospital"] : ["branch", "hospital", "installation"];
  const keys = (Object.keys(SETTINGS) as SettingKey[]).filter((k) => level.includes(SETTINGS[k].scope));
  const now = new Date();
  const rows = await getDb().setting.findMany({
    where: { key: { in: keys }, OR: [
      { hospitalId: null, branchId: null },
      ...(place.hospitalId ? [{ hospitalId: place.hospitalId, branchId: null }] : []),
      ...(place.branchId ? [{ branchId: place.branchId }] : []),
    ] },
    orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
  });
  const by = await names(rows.map((r) => r.createdById));
  return keys.map((key) => {
    const own = rows.filter((r) => r.key === key);
    const past = own.filter((r) => r.effectiveFrom <= now);
    const row = past.find((r) => r.branchId) ?? past.find((r) => r.hospitalId) ?? past[0];
    // Newest first, so the last one still to come is the next to take effect.
    const next = own.filter((r) => r.effectiveFrom > now && r.branchId === place.branchId && r.hospitalId === place.hospitalId).at(-1);
    return {
      key, definition: SETTINGS[key], value: row ? row.value : SETTINGS[key].default,
      origin: !row ? "default" : row.branchId ? "branch" : row.hospitalId ? "hospital" : "installation",
      changedAt: row?.createdAt ?? null, changedBy: row?.createdById ? by.get(row.createdById) ?? null : null,
      next: next ? { value: next.value, from: next.effectiveFrom } : null,
    };
  });
}

/** Every value one setting has had at one place, newest first. */
export async function settingHistory(actor: Actor, key: string, asked: SettingPlace) {
  if (!Object.hasOwn(SETTINGS, key)) throw new Invalid("There is no such setting.");
  const place = await placeOf(actor, asked, "read");
  const rows = await getDb().setting.findMany({ where: { key, ...place }, orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }], take: 50 });
  const by = await names(rows.map((r) => r.createdById));
  return rows.map((r) => ({ id: r.id, value: r.value, from: r.effectiveFrom, changedAt: r.createdAt, changedBy: r.createdById ? by.get(r.createdById) ?? null : null }));
}

export async function saveSetting(actor: Actor, key: string, place: SettingPlace, typed: string, from?: Date) {
  const definition: SettingDefinition | undefined = Object.hasOwn(SETTINGS, key) ? SETTINGS[key as SettingKey] : undefined;
  if (!definition) throw new Invalid("There is no such setting.");
  const { hospitalId, branchId } = await placeOf(actor, place, "update");
  if (definition.scope === "installation" && hospitalId) throw new Invalid("This setting is for the whole installation.");
  if (definition.scope === "hospital" && branchId) throw new Invalid("This setting is for the whole hospital.");
  const parsed = parseSetting(key as SettingKey, typed);
  if ("problem" in parsed) throw new Invalid(parsed.problem);
  if (from && from < new Date(Date.now() - 60_000)) throw new Invalid("Choose now or a later date.");
  return auditedChange(actor, { action: "setting.changed", entityType: "setting", branchId: branchId ?? undefined, fields: [key] }, (tx) =>
    tx.setting.create({ data: {
      key, value: parsed.value, hospitalId, branchId, effectiveFrom: from ?? new Date(), createdById: actor.userId,
    } }));
}

/** Adds a row with the starting value, so the history stays whole. */
export async function resetSetting(actor: Actor, key: string, place: SettingPlace) {
  const value = Object.hasOwn(SETTINGS, key) ? SETTINGS[key as SettingKey].default : "";
  return saveSetting(actor, key, place, Array.isArray(value) ? value.join("\n") : String(value));
}
