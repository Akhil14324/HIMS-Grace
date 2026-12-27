/**
 * The surgeries that can be booked: a service with a usual length and anaesthesia. Like all services
 * they are shared by the installation, so only installation-wide roles change them. Prices are set
 * under Prices, for each hospital.
 */
import "server-only";

import type { AnaesthesiaType } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { authorize, requirePermission, type Actor } from "@/modules/access/service";
import { auditedChange } from "@/modules/audit/service";
import { ANAESTHESIA_LABEL } from "@/modules/theatre/policy";
import { getDb } from "@/server/db/client";
import { refusedBy } from "@/server/db/lock";

const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
const SHOWN = 100;

export async function listSurgeries(actor: Actor, q = "") {
  await authorize(actor, "catalogue", "create");
  const has = { contains: q.trim().slice(0, 80), mode: "insensitive" as const }, now = new Date();
  const where = { category: "SURGERY", OR: [{ name: has }, { code: has }] };
  const [total, rows] = await Promise.all([
    getDb().service.count({ where }),
    getDb().service.findMany({
      where, orderBy: { name: "asc" }, take: SHOWN,
      select: {
        id: true, code: true, name: true, isActive: true, surgery: { select: { minutes: true, anaesthesia: true, isActive: true, version: true } },
        prices: { where: { effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }] }, select: { id: true }, take: 1 },
      },
    }),
  ]);
  return { total, rows: rows.map(({ prices, ...s }) => ({ ...s, priced: prices.length > 0 })) };
}

export interface SurgeryInput { name: string; minutes: string; anaesthesia: string }

function checked(input: SurgeryInput) {
  const minutes = Number(input.minutes);
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) throw new Invalid("The usual length must be from 5 minutes to 24 hours.");
  if (!Object.hasOwn(ANAESTHESIA_LABEL, input.anaesthesia)) throw new Invalid("Choose the usual anaesthesia.");
  return { name: text(input.name, "Name", 120), usual: { minutes, anaesthesia: input.anaesthesia as AnaesthesiaType } };
}

export async function addSurgery(actor: Actor, input: SurgeryInput & { code: string }) {
  await requirePermission(actor, "catalogue", "create", {});
  const { name, usual } = checked(input);
  const code = text(input.code, "Code", 20).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]*$/.test(code)) throw new Invalid("Code: use letters, digits and hyphens, for example SUR-CATARACT.");
  const theatre = await getDb().module.findUniqueOrThrow({ where: { code: "operation-theatre" }, select: { id: true } });
  try {
    return await auditedChange(actor, { action: "surgery.created", entityType: "service" }, (tx) => tx.service.create({ data: {
      code, name, moduleId: theatre.id, category: "SURGERY", billHeading: "SURGERY", quantityEditable: false, createdById: actor.userId,
      surgery: { create: { ...usual, createdById: actor.userId } },
    } }));
  } catch (error) {
    if (refusedBy(error, "service_code")) throw new Invalid("A service with that code exists already.");
    throw error;
  }
}

/** Also makes bookable a surgery that was typed in, or loaded from a file, as a service only. */
export async function updateSurgery(actor: Actor, serviceId: string, input: SurgeryInput & { isActive: boolean; version: number }) {
  await requirePermission(actor, "catalogue", "update", {});
  const { name, usual } = checked(input);
  if (!uuid(serviceId) || !(await getDb().service.count({ where: { id: serviceId, category: "SURGERY" } }))) throw new Invalid("No such surgery.");
  return auditedChange(actor, { action: "surgery.updated", entityType: "service", fields: ["name", "minutes", "anaesthesia", "isActive"] }, async (tx) => {
    const data = { ...usual, isActive: input.isActive };
    const { count } = await tx.surgery.updateMany({ where: { serviceId, version: input.version }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) {
      if (input.version || await tx.surgery.count({ where: { serviceId } })) throw new Invalid("Someone else changed this surgery. Reload and try again.");
      await tx.surgery.create({ data: { ...data, serviceId, createdById: actor.userId } });
    }
    await tx.service.update({ where: { id: serviceId }, data: { name, updatedById: actor.userId } });
    return { id: serviceId };
  });
}
