import type { Prisma } from "../../src/generated/prisma/client";
import { services } from "../../prisma/demo-setup";
import { demoHospitals } from "../../src/modules/organization/demo-data";

const hospitalCodes = demoHospitals.map((h) => h.branches[0].id.split("-")[0]);

/**
 * Adds the demonstration services, the department that performs each, and the theatre booking
 * rule to the demonstration branches. Only adds what is missing: a service a branch already
 * sends somewhere is left as it is. Safe to run again.
 */
export async function addRouting(db: Prisma.TransactionClient): Promise<{ links: number; rules: number }> {
  const modules = new Map((await db.module.findMany({ select: { id: true, code: true } })).map((m) => [m.code, m.id]));
  await db.service.createMany({ skipDuplicates: true, data: services.map(([code, name, module, category, , minutes]) =>
    ({ code, name, category, moduleId: modules.get(module)!, defaultTurnaroundMinutes: minutes })) });
  const serviceIds = new Map((await db.service.findMany({ select: { id: true, code: true } })).map((s) => [s.code, s.id]));

  const branches = await db.branch.findMany({
    where: { hospital: { code: { in: hospitalCodes } } },
    select: { id: true, departments: { select: { id: true, code: true } }, serviceDepartments: { select: { serviceId: true } } },
  });
  const added = { links: 0, rules: 0 };
  for (const branch of branches) {
    const departments = new Map(branch.departments.map((d) => [d.code, d.id]));
    const linked = new Set(branch.serviceDepartments.map((s) => s.serviceId));
    const links = services.flatMap(([code, , , , dept]) => {
      const serviceId = serviceIds.get(code)!;
      const departmentId = departments.get(dept);
      return departmentId && !linked.has(serviceId) ? [{ serviceId, branchId: branch.id, departmentId }] : [];
    });
    if (links.length) added.links += (await db.serviceDepartment.createMany({ data: links })).count;

    const key = { branchId: branch.id, code: "OT-BOOKING" };
    if (await db.routingRule.findUnique({ where: { branchId_code: key }, select: { id: true } })) continue;
    const { id: ruleId } = await db.routingRule.create({ data: { ...key, serviceId: serviceIds.get("OT-BOOK")! } });
    await db.routingRuleStep.createMany({ data: [
      { ruleId, stepKey: "assessment", serviceId: serviceIds.get("ANAES-PAC")! },
      { ruleId, stepKey: "preauth", serviceId: serviceIds.get("INS-PREAUTH")!, condition: "IF_INSURED" },
      { ruleId, stepKey: "theatre", serviceId: serviceIds.get("OT-BOOK")!, dependsOnStepKeys: ["assessment"] },
    ] });
    added.rules += 1;
  }
  // No actor: this is run from a trusted computer, not by a signed-in user.
  if (added.links || added.rules) {
    await db.auditLog.create({ data: {
      action: "routing.demo_added", outcome: "SUCCESS", entityType: "service_department",
      requestId: crypto.randomUUID(), metadata: { source: "demo-routing", ...added },
    } });
  }
  return added;
}
