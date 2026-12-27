/**
 * Modules and services are shared by the whole installation, so only installation-wide roles
 * change them. Which department uses or performs them is each hospital's own choice.
 */
import "server-only";

import { BillHeading } from "@/generated/prisma/client";

import { code, Invalid, text } from "@/modules/access/errors";
import { branchesIn, reachOf } from "@/modules/access/reach";
import { authorize, requirePermission, type Actor } from "@/modules/access/service";
import { auditedChange } from "@/modules/audit/service";
import { getDb } from "@/server/db/client";

export async function listCatalogue(actor: Actor) {
  await authorize(actor, "catalogue", "read");
  const [modules, services] = await Promise.all([
    getDb().module.findMany({ orderBy: { name: "asc" }, select: { id: true, code: true, name: true, isActive: true, isCore: true } }),
    getDb().service.findMany({
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, isActive: true, module: { select: { name: true } } },
    }),
  ]);
  return { modules, services };
}

/** Modules and services with the departments using them, limited to the caller's hospitals. */
export async function listMappings(actor: Actor) {
  const branch = branchesIn(reachOf((await authorize(actor, "catalogue", "create")).grants));
  const department = { select: { name: true, branch: { select: { name: true } } } } as const;
  const [modules, services] = await Promise.all([
    getDb().module.findMany({
      orderBy: { name: "asc" },
      include: { departmentModules: { where: { isEnabled: true, department: { branch } }, include: { department } } },
    }),
    getDb().service.findMany({
      orderBy: { code: "asc" },
      include: {
        module: { select: { name: true } },
        serviceDepartments: { where: { isActive: true, department: { branch } }, include: { department } },
      },
    }),
  ]);
  return { modules, services };
}

export async function renameService(actor: Actor, id: string, name: string) {
  await requirePermission(actor, "catalogue", "update", {});
  return auditedChange(actor, { action: "service.updated", entityType: "service", fields: ["name"] }, (tx) =>
    tx.service.update({ where: { id }, data: { name: text(name, "Name"), updatedById: actor.userId } }));
}

/** Module names come from src/modules/registry.ts; only availability is changed here. */
export async function setModuleActive(actor: Actor, id: string, isActive: boolean) {
  await requirePermission(actor, "catalogue", "update", {});
  return auditedChange(actor, { action: "module.updated", entityType: "module", fields: ["isActive"] }, (tx) =>
    tx.module.update({ where: { id }, data: { isActive } }));
}

/** What the departments of one branch perform, limited to the caller's hospitals. */
export async function listBranchServices(actor: Actor, branchId: string) {
  const reach = reachOf((await authorize(actor, "catalogue", "create")).grants);
  return getDb().serviceDepartment.findMany({
    where: { isActive: true, department: { AND: [{ branchId }, { branch: branchesIn(reach) }] } },
    select: { id: true, service: { select: { name: true, code: true } }, department: { select: { id: true, name: true } } },
    orderBy: [{ service: { code: "asc" } }],
  });
}

export async function createService(actor: Actor, input: { code: string; name: string; moduleId: string; category: string }) {
  await requirePermission(actor, "catalogue", "create", {});
  const data = {
    code: code(input.code), name: text(input.name, "Name"), moduleId: input.moduleId,
    category: code(input.category, "Category"), createdById: actor.userId,
  };
  return auditedChange(actor, { action: "service.created", entityType: "service" }, (tx) => tx.service.create({ data }));
}

export async function setServiceActive(actor: Actor, id: string, isActive: boolean) {
  await requirePermission(actor, "catalogue", "update", {});
  return auditedChange(actor, { action: "service.updated", entityType: "service", fields: ["isActive"] }, (tx) =>
    tx.service.update({ where: { id }, data: { isActive, updatedById: actor.userId } }));
}

async function writableDepartment(actor: Actor, departmentId: string) {
  const row = await getDb().department.findUnique({
    where: { id: departmentId }, select: { branchId: true, branch: { select: { hospitalId: true } } },
  });
  if (!row) throw new Invalid("No such department.");
  await requirePermission(actor, "catalogue", "update", { hospitalId: row.branch.hospitalId });
  return row;
}

/** What one department has switched on and performs. The caller has already loaded it in scope. */
export async function departmentSetup(actor: Actor, departmentId: string) {
  await authorize(actor, "catalogue", "read");
  const [modules, services] = await Promise.all([
    getDb().departmentModule.findMany({ where: { departmentId, isEnabled: true }, include: { module: { select: { name: true } } } }),
    getDb().serviceDepartment.findMany({ where: { departmentId, isActive: true }, include: { service: { select: { name: true, code: true } } } }),
  ]);
  return { modules, services };
}

export async function setDepartmentModule(actor: Actor, departmentId: string, moduleId: string, isEnabled: boolean) {
  const { branchId } = await writableDepartment(actor, departmentId);
  const key = { departmentId, moduleId };
  if (isEnabled && !(await getDb().module.findFirst({ where: { id: moduleId, isActive: true } }))) {
    throw new Invalid("That module is switched off.");
  }
  return auditedChange(actor, { action: isEnabled ? "department.module_enabled" : "department.module_disabled", entityType: "department_module", branchId }, (tx) =>
    tx.departmentModule.upsert({
      where: { departmentId_moduleId: key },
      update: { isEnabled, updatedById: actor.userId },
      create: { ...key, isEnabled, createdById: actor.userId },
    }));
}

export async function addDepartmentService(actor: Actor, departmentId: string, serviceId: string) {
  const { branchId } = await writableDepartment(actor, departmentId);
  if (await getDb().serviceDepartment.findFirst({ where: { departmentId, serviceId, isActive: true } })) {
    throw new Invalid("The department already performs that service.");
  }
  if (!(await getDb().service.findFirst({ where: { id: serviceId, isActive: true } }))) {
    throw new Invalid("That service is switched off.");
  }
  return auditedChange(actor, { action: "service.department_added", entityType: "service_department", branchId }, (tx) =>
    tx.serviceDepartment.create({ data: { departmentId, serviceId, branchId, createdById: actor.userId } }));
}

export async function removeDepartmentService(actor: Actor, id: string) {
  const row = await getDb().serviceDepartment.findUnique({ where: { id }, select: { departmentId: true } });
  if (!row) throw new Invalid("No such entry.");
  const { branchId } = await writableDepartment(actor, row.departmentId);
  return auditedChange(actor, { action: "service.department_removed", entityType: "service_department", branchId }, (tx) =>
    tx.serviceDepartment.update({ where: { id }, data: { isActive: false, effectiveTo: new Date(), updatedById: actor.userId } }));
}

export const SERVICE_PAGE = 50;

/** One page of services for the list screen, with the departments of the caller's hospitals. */
export async function browseServices(actor: Actor, input: { q?: string; status?: string; page?: number }) {
  const branch = branchesIn(reachOf((await authorize(actor, "catalogue", "create")).grants));
  const q = input.q?.trim().slice(0, 80) ?? "";
  const has = { contains: q, mode: "insensitive" as const };
  const where = {
    ...(input.status === "active" ? { isActive: true } : input.status === "off" ? { isActive: false } : {}),
    ...(q ? { OR: [{ name: has }, { code: has }, { module: { name: has } }] } : {}),
  };
  const page = Math.max(1, Math.trunc(input.page ?? 1) || 1);
  const [total, rows] = await Promise.all([
    getDb().service.count({ where }),
    getDb().service.findMany({
      where, orderBy: { code: "asc" }, skip: (page - 1) * SERVICE_PAGE, take: SERVICE_PAGE,
      include: {
        module: { select: { name: true } },
        serviceDepartments: { where: { isActive: true, department: { branch } }, include: { department: { select: { name: true, branch: { select: { name: true } } } } } },
      },
    }),
  ]);
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / SERVICE_PAGE)) };
}

export interface ServiceBilling {
  billHeading: string;
  taxPercent: string;
  minutes: string;
  priceEditable: boolean;
  quantityEditable: boolean;
}

/** How a service is billed and how long it may take. Bills already made keep what they had. */
export async function updateServiceBilling(actor: Actor, id: string, input: ServiceBilling) {
  await requirePermission(actor, "catalogue", "update", {});
  const billHeading = Object.values(BillHeading).find((h) => h === input.billHeading);
  if (!billHeading) throw new Invalid("Choose a bill heading.");
  const tax = Number(input.taxPercent.trim() || "0");
  if (!Number.isFinite(tax) || tax < 0 || tax > 100) throw new Invalid("Tax must be from 0 to 100.");
  const minutes = input.minutes.trim() ? Number(input.minutes) : null;
  if (minutes !== null && (!Number.isInteger(minutes) || minutes < 1 || minutes > 525_600)) throw new Invalid("Time allowed must be a whole number of minutes.");
  return auditedChange(actor, { action: "service.updated", entityType: "service", fields: ["billHeading", "taxPercent", "defaultTurnaroundMinutes", "priceEditable", "quantityEditable"] }, (tx) =>
    tx.service.update({ where: { id }, data: {
      billHeading, taxPercent: tax, defaultTurnaroundMinutes: minutes, priceEditable: input.priceEditable, quantityEditable: input.quantityEditable, version: { increment: 1 }, updatedById: actor.userId,
    } }));
}
