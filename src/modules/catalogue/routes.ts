/**
 * Routing rules: the steps a service needs in one branch, and what each waits for. A rule in use is
 * never edited, because requests point at it: switch it off and add its replacement.
 */
import "server-only";

import type { Priority, VisitType } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";
import { branchesIn, reachOf } from "@/modules/access/reach";
import { authorize, requirePermission, type Actor } from "@/modules/access/service";
import { auditedChange } from "@/modules/audit/service";
import { brokenDependencies, PRIORITIES } from "@/modules/work/policy";
import { getDb } from "@/server/db/client";

export const MAX_STEPS = 6;
export const VISIT_TYPES: VisitType[] = ["OUTPATIENT", "INPATIENT", "EMERGENCY"];

export interface StepInput {
  serviceId: string;
  /** "" for nothing, "all" for every earlier step, or the number of one earlier step. */
  after: string;
  optional: boolean;
  insuredOnly: boolean;
  dueWithinMinutes: string;
}

export interface RouteInput {
  branchId: string;
  serviceId: string;
  visitType: string;
  priority: string;
  steps: StepInput[];
}

/** Branches the caller may set routes for. */
export async function routableBranches(actor: Actor) {
  const reach = reachOf((await authorize(actor, "catalogue", "update")).grants);
  return getDb().branch.findMany({
    where: { AND: [{ isActive: true }, branchesIn(reach)] },
    select: { id: true, name: true, hospital: { select: { name: true } } }, orderBy: { name: "asc" },
  });
}

/** The branch's rules in force, and which departments perform each step now. */
export async function listRoutes(actor: Actor, branchId: string) {
  const reach = reachOf((await authorize(actor, "catalogue", "update")).grants);
  const now = new Date();
  const [rules, places] = await Promise.all([
    getDb().routingRule.findMany({
      where: { branchId, branch: branchesIn(reach), isActive: true, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }] },
      include: {
        service: { select: { name: true, isActive: true } },
        routingRuleSteps: { include: { service: { select: { name: true, isActive: true } } }, orderBy: { stepKey: "asc" } },
      },
      orderBy: [{ service: { name: "asc" } }, { effectiveFrom: "desc" }],
    }),
    // The same test the router applies: switched-on departments with the service's module enabled.
    getDb().serviceDepartment.findMany({
      where: {
        branchId, branch: branchesIn(reach), isActive: true, service: { isActive: true },
        effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
        department: { isActive: true },
      },
      select: {
        serviceId: true, service: { select: { moduleId: true } },
        department: { select: { name: true, departmentModules: { where: { isEnabled: true, module: { isActive: true } }, select: { moduleId: true } } } },
      },
      orderBy: { rank: "asc" },
    }),
  ]);
  const performers = new Map<string, string[]>();
  for (const p of places) {
    if (!p.department.departmentModules.some((m) => m.moduleId === p.service.moduleId)) continue;
    const names = performers.get(p.serviceId) ?? [];
    if (!names.includes(p.department.name)) names.push(p.department.name);
    performers.set(p.serviceId, names);
  }
  return rules.map((rule) => ({
    id: rule.id, code: rule.code, service: rule.service.name, visitType: rule.visitType, priority: rule.priority,
    steps: rule.routingRuleSteps.map((s) => ({
      key: s.stepKey, service: s.service.name, isMandatory: s.isMandatory, insuredOnly: s.condition === "IF_INSURED",
      dueWithinMinutes: s.dueWithinMinutes, after: s.dependsOnStepKeys, departments: performers.get(s.serviceId) ?? [],
    })),
  }));
}

function parseSteps(input: StepInput[]) {
  const steps = input.map((s, i) => {
    if (!s.serviceId) throw new Invalid(`Step ${i + 1}: choose a service. Leave unused steps at the end.`);
    const earlier = Array.from({ length: i }, (_, n) => `step-${n + 1}`);
    const dependsOnStepKeys = s.after === "all" ? earlier : s.after ? [`step-${s.after}`] : [];
    if (dependsOnStepKeys.some((k) => !earlier.includes(k))) throw new Invalid(`Step ${i + 1} can wait only for an earlier step.`);
    const due = s.dueWithinMinutes.trim();
    if (due && (!/^\d{1,5}$/.test(due) || Number(due) < 1 || Number(due) > 43_200)) {
      throw new Invalid(`Step ${i + 1}: minutes must be from 1 to 43200 (30 days).`);
    }
    return {
      stepKey: `step-${i + 1}`, serviceId: s.serviceId, isMandatory: !s.optional,
      condition: s.insuredOnly ? "IF_INSURED" as const : "ALWAYS" as const,
      dependsOnStepKeys, dueWithinMinutes: due ? Number(due) : null,
    };
  });
  if (!steps.length || steps.length > MAX_STEPS) throw new Invalid(`Add from 1 to ${MAX_STEPS} steps.`);
  if (brokenDependencies(steps)) throw new Invalid("Those steps wait on each other.");
  if (!steps.some((s) => s.isMandatory && s.condition === "ALWAYS")) throw new Invalid("At least one step must always be done.");
  return steps;
}

async function writableBranch(actor: Actor, branchId: string) {
  const branch = await getDb().branch.findUnique({ where: { id: branchId }, select: { hospitalId: true, isActive: true } });
  if (!branch) throw new Invalid("No such branch.");
  await requirePermission(actor, "catalogue", "update", { hospitalId: branch.hospitalId });
  if (!branch.isActive) throw new Invalid("That branch is switched off.");
}

export async function addRoute(actor: Actor, input: RouteInput) {
  await writableBranch(actor, input.branchId);
  const visitType = VISIT_TYPES.find((v) => v === input.visitType) ?? null;
  const priority: Priority | null = PRIORITIES.find((p) => p === input.priority) ?? null;
  if ((input.visitType && !visitType) || (input.priority && !priority)) throw new Invalid("Choose a visit type and priority from the lists.");
  const steps = parseSteps(input.steps);
  const { branchId, serviceId } = input;
  return auditedChange(actor, { action: "routing.rule_added", entityType: "routing_rule", branchId }, async (tx) => {
    // Two people adding the same rule must not both succeed.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`routing:${branchId}:${serviceId}`}, 0))`;
    const wanted = [...new Set([serviceId, ...steps.map((s) => s.serviceId)])];
    if ((await tx.service.count({ where: { id: { in: wanted }, isActive: true } })) !== wanted.length) {
      throw new Invalid("One of those services is switched off or does not exist.");
    }
    const same = await tx.routingRule.count({
      where: { branchId, serviceId, visitType, priority, isActive: true, OR: [{ effectiveTo: null }, { effectiveTo: { gt: new Date() } }] },
    });
    if (same) throw new Invalid("That service already has a route for this visit type and priority. Switch it off first.");
    const service = await tx.service.findUniqueOrThrow({ where: { id: serviceId }, select: { code: true } });
    const code = `${service.code}-R${(await tx.routingRule.count({ where: { branchId, serviceId } })) + 1}`;
    return tx.routingRule.create({
      data: { branchId, serviceId, visitType, priority, code, createdById: actor.userId, routingRuleSteps: { create: steps } },
    });
  });
}

/** Requests already routed keep their tasks. */
export async function switchOffRoute(actor: Actor, id: string) {
  const rule = await getDb().routingRule.findUnique({
    where: { id }, select: { branchId: true, branch: { select: { hospitalId: true } } },
  });
  if (!rule) throw new Invalid("No such route.");
  await requirePermission(actor, "catalogue", "update", { hospitalId: rule.branch.hospitalId });
  return auditedChange(actor, { action: "routing.rule_switched_off", entityType: "routing_rule", branchId: rule.branchId }, async (tx) => {
    const { count } = await tx.routingRule.updateMany({
      where: { id, isActive: true }, data: { isActive: false, updatedById: actor.userId, version: { increment: 1 } },
    });
    if (!count) throw new Invalid("That route is already switched off.");
    return { id };
  });
}
