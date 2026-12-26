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

/** Every row for one place, newest first, for the settings screen. */
export async function settingRows(actor: Actor, place: SettingPlace) {
  await requirePermission(actor, "setting", "read", { hospitalId: place.hospitalId ?? undefined });
  return getDb().setting.findMany({
    where: { hospitalId: place.hospitalId ?? null, branchId: place.branchId ?? null },
    orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }], take: 1000,
  });
}

export async function saveSetting(actor: Actor, key: string, place: SettingPlace, typed: string, from?: Date) {
  const definition: SettingDefinition | undefined = SETTINGS[key as SettingKey];
  if (!definition) throw new Invalid("There is no such setting.");
  const branch = place.branchId
    ? await getDb().branch.findUnique({ where: { id: place.branchId }, select: { id: true, hospitalId: true } }) : null;
  if (place.branchId && !branch) throw new Invalid("No such branch.");
  const hospitalId = branch?.hospitalId ?? place.hospitalId ?? null;
  if (definition.scope === "installation" && hospitalId) throw new Invalid("This setting is for the whole installation.");
  if (definition.scope === "hospital" && branch) throw new Invalid("This setting is for the whole hospital.");
  await requirePermission(actor, "setting", "update", { hospitalId: hospitalId ?? undefined });
  const parsed = parseSetting(key as SettingKey, typed);
  if ("problem" in parsed) throw new Invalid(parsed.problem);
  if (from && from < new Date(Date.now() - 60_000)) throw new Invalid("Choose now or a later date.");
  return auditedChange(actor, { action: "setting.changed", entityType: "setting", branchId: branch?.id, fields: [key] }, (tx) =>
    tx.setting.create({ data: {
      key, value: parsed.value, hospitalId, branchId: branch?.id ?? null, effectiveFrom: from ?? new Date(), createdById: actor.userId,
    } }));
}
