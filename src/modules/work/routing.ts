/**
 * Turns a request into the tasks configuration calls for. Departments come only from
 * configuration: nothing here names a department, and the requester cannot choose one.
 */
import "server-only";

import type { Prisma, Priority, VisitType } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";

import { brokenDependencies, mostSpecific } from "./policy";

export interface Wanted {
  serviceId: string;
  branchId: string;
  visitType: VisitType | null;
  priority: Priority;
  insured: boolean;
}

export interface PlannedStep {
  stepKey: string;
  serviceId: string;
  serviceName: string;
  isMandatory: boolean;
  dependsOnStepKeys: string[];
  dueWithinMinutes: number | null;
  departmentId: string;
  serviceDepartmentId: string;
  teamId: string | null;
  documents: { documentType: string; isMandatory: boolean }[];
}

export interface Plan {
  ruleId: string | null;
  steps: PlannedStep[];
  /** Mandatory services no switched-on department performs. Any makes the request unrouted. */
  missing: string[];
}

const service = { include: { serviceDocumentRequirements: true } } as const;

export async function planRoute(tx: Prisma.TransactionClient, wanted: Wanted, now = new Date()): Promise<Plan> {
  const inForce = { isActive: true, effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }] };
  const rules = await tx.routingRule.findMany({
    where: { serviceId: wanted.serviceId, branchId: wanted.branchId, ...inForce },
    include: { routingRuleSteps: { include: { service, team: true }, orderBy: { stepKey: "asc" } } },
  });
  const [rule] = mostSpecific(rules, wanted, (a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime());
  const all = rule?.routingRuleSteps.length
    ? rule.routingRuleSteps
    // Without a rule there is one step: the service that was asked for.
    : [{
      stepKey: "request", service: await tx.service.findUniqueOrThrow({ where: { id: wanted.serviceId }, ...service }),
      team: null, condition: "ALWAYS" as const, isMandatory: true, dependsOnStepKeys: [] as string[], dueWithinMinutes: null,
    }];
  if (brokenDependencies(all)) throw new Invalid("The routing rule for this service is wrong. Ask an administrator.");

  const wantedSteps = all.filter((s) => s.condition !== "IF_INSURED" || wanted.insured);
  const steps: PlannedStep[] = [];
  const missing: string[] = [];
  for (const step of wantedSteps) {
    const moduleId = step.service.moduleId;
    const places = step.service.isActive ? await tx.serviceDepartment.findMany({
      where: {
        serviceId: step.service.id, branchId: wanted.branchId, ...inForce,
        department: { isActive: true, departmentModules: { some: { moduleId, isEnabled: true, module: { isActive: true } } } },
      },
    }) : [];
    const [place] = mostSpecific(places, wanted, (a, b) => a.rank - b.rank);
    if (!place) {
      if (step.isMandatory) missing.push(step.service.name);
      continue;
    }
    steps.push({
      stepKey: step.stepKey,
      serviceId: step.service.id,
      serviceName: step.service.name,
      isMandatory: step.isMandatory,
      dependsOnStepKeys: step.dependsOnStepKeys,
      dueWithinMinutes: step.dueWithinMinutes ?? step.service.defaultTurnaroundMinutes,
      departmentId: place.departmentId,
      serviceDepartmentId: place.id,
      // A team of another department could not be given the task.
      teamId: step.team?.isActive && step.team.departmentId === place.departmentId ? step.team.id : null,
      documents: step.service.serviceDocumentRequirements.map((d) => ({ documentType: d.documentType, isMandatory: d.isMandatory })),
    });
  }
  // A step that was left out holds nothing up.
  const kept = new Set(steps.map((s) => s.stepKey));
  for (const step of steps) step.dependsOnStepKeys = step.dependsOnStepKeys.filter((k) => kept.has(k));
  if (!steps.length && !missing.length) missing.push("any department for this service");
  return { ruleId: rule?.id ?? null, steps, missing };
}
