/** Emergency attendances of today, and the medico-legal form of a visit. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { encounterWhere, placeWhere, visitWhere } from "@/modules/access/policy";
import { authorize, permits, requirePermission, type Actor } from "@/modules/access/service";
import { isDate, localParts, parseClock, zonedTime } from "@/modules/appointments/policy";
import { recordAudit } from "@/modules/audit/service";
import { setCaseType } from "@/modules/care/service";
import { announce } from "@/modules/events/service";
import { patientLabels } from "@/modules/patients/service";
import { ACTIVE } from "@/modules/queue/policy";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

import { by, uuid } from "./reach";

/** Emergency visits that began today or are still open, most urgent first, then longest waiting. */
export async function emergencyList(actor: Actor, branch: { id: string; timezone: string }) {
  const access = await authorize(actor, "visit", "read");
  const since = zonedTime(localParts(new Date(), branch.timezone).date, 0, branch.timezone);
  const visits = await getDb().visit.findMany({
    where: { AND: [visitWhere(access), { branchId: branch.id, type: "EMERGENCY", status: { not: "CANCELLED" }, OR: [{ startedAt: { gte: since } }, { status: "OPEN" }] }] },
    select: {
      id: true, visitNumber: true, patientId: true, status: true, startedAt: true, caseType: true, department: { select: { name: true } },
      queueEntries: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, version: true, priority: true, prioritySetById: true, status: true, tokenPrefix: true, tokenNumber: true, departmentId: true } },
      encounters: { orderBy: { createdAt: "asc" }, select: { id: true, status: true, departmentId: true, providerId: true, startedAt: true, provider: { select: { name: true } } } },
    },
    orderBy: { startedAt: "desc" }, take: 50,
  });
  const patientIds = visits.map((v) => v.patientId);
  const [labels, admitted] = await Promise.all([
    patientLabels(actor, patientIds),
    getDb().admission.findMany({ where: { patientId: { in: patientIds }, status: "ADMITTED" }, select: { id: true, patientId: true } }),
    recordAudit({ ...by(actor), action: "emergency.list", outcome: "SUCCESS", entityType: "visit", branchId: branch.id, metadata: { results: visits.length } }),
  ]);
  const rank = { EMERGENCY: 0, URGENT: 1, ROUTINE: 2 };
  const opens = permits(actor, "admission", "read", { branchId: branch.id });
  return visits.map((v) => {
    const seen = v.encounters.find((e) => e.status === "IN_PROGRESS" || e.status === "COMPLETED");
    const entry = v.queueEntries[0] ?? null;
    return {
      id: v.id, number: v.visitNumber, status: v.status, patient: labels.get(v.patientId) ?? null, department: v.department?.name ?? "—", arrivedAt: v.startedAt,
      seenAt: seen?.startedAt ?? null, doctor: seen?.provider?.name ?? null, encounterId: v.encounters[0]?.id ?? null, isMedicoLegal: v.caseType === "MEDICO_LEGAL",
      entry, triaged: !!entry?.prioritySetById, admissionId: opens ? admitted.find((a) => a.patientId === v.patientId)?.id ?? null : null, isAdmitted: admitted.some((a) => a.patientId === v.patientId),
      /** Clinical staff of the department, or the doctor named, decide how urgent it is. The service checks again. */
      mayTriage: !!entry && ACTIVE.includes(entry.status)
        && actor.grants.some((g) => g.resource === "encounter" && g.action === "update" && g.branchId === branch.id && g.departmentId === entry.departmentId),
    };
  }).sort((a, b) => Number(!!a.seenAt) - Number(!!b.seenAt) || rank[a.entry?.priority ?? "ROUTINE"] - rank[b.entry?.priority ?? "ROUTINE"] || a.arrivedAt.getTime() - b.arrivedAt.getTime());
}

const caseRow = {
  id: true, visitNumber: true, patientId: true, branchId: true, type: true, status: true, startedAt: true, caseType: true, branch: { select: { name: true, timezone: true } },
  medicoLegalCase: true,
} satisfies Prisma.VisitSelect;

/** Doctors of a department that is treating the visit. */
async function mayWrite(actor: Actor, visit: { id: string; branchId: string; patientId: string }) {
  const access = await authorize(actor, "encounter", "approve");
  const encounter = await getDb().encounter.findFirst({
    where: { AND: [{ visitId: visit.id, status: { not: "CANCELLED" } }, placeWhere(access) as Prisma.EncounterWhereInput] }, select: { departmentId: true },
  });
  if (!encounter) throw new Invalid("Only a doctor of the treating department fills in this form.");
  await requirePermission(actor, "encounter", "approve", { branchId: visit.branchId, departmentId: encounter.departmentId, patientId: visit.patientId });
}

/** A visit's medico-legal form, for those who may read its clinical notes. Null when out of reach. */
export async function getMedicoLegalCase(actor: Actor, visitId: string) {
  const access = await authorize(actor, "encounter", "read");
  const visit = uuid(visitId) ? await getDb().visit.findFirst({ where: { id: visitId, encounters: { some: encounterWhere(access) } }, select: caseRow }) : null;
  if (!visit) return null;
  await recordAudit({ ...by(actor), action: "medico_legal.view", outcome: "SUCCESS", entityType: "visit", entityId: visit.id, patientId: visit.patientId, branchId: visit.branchId });
  const patient = (await patientLabels(actor, [visit.patientId])).get(visit.patientId) ?? null;
  const form = visit.medicoLegalCase;
  const people = form ? await getDb().user.findMany({ where: { id: { in: [form.createdById, form.updatedById].flatMap((id) => id ?? []) } }, select: { id: true, name: true } }) : [];
  return {
    ...visit, patient, writtenBy: people.find((p) => p.id === form?.createdById)?.name ?? null, changedBy: people.find((p) => p.id === form?.updatedById)?.name ?? null,
    mayWrite: permits(actor, "encounter", "approve", { branchId: visit.branchId }),
  };
}

export interface MedicoLegalInput {
  injuries: string;
  broughtBy: string;
  policeStation: string;
  policeNumber: string;
  informedDate: string;
  informedTime: string;
  /** 0 for a new form. */
  version: number;
}

/** Opens the form, which gives it a number and marks the visit, or corrects it. */
export async function saveMedicoLegalCase(actor: Actor, visitId: string, input: MedicoLegalInput) {
  const visit = uuid(visitId) ? await getDb().visit.findFirst({ where: { id: visitId, encounters: { some: encounterWhere(await authorize(actor, "encounter", "read")) } }, select: caseRow }) : null;
  if (!visit) throw new Invalid("No such visit.");
  await mayWrite(actor, visit);
  const some = (value: string, label: string, max = 120) => (value.trim() ? text(value, label, max) : null);
  let informedAt: Date | null = null;
  if (input.informedDate || input.informedTime) {
    const minute = parseClock(input.informedTime);
    if (!isDate(input.informedDate) || minute === null) throw new Invalid("Give both the date and the time the police were informed.");
    informedAt = zonedTime(input.informedDate, minute, visit.branch.timezone);
    if (informedAt > new Date()) throw new Invalid("The police cannot have been informed later than now.");
  }
  const data = {
    injuries: text(input.injuries, "Injuries", 4000), broughtBy: some(input.broughtBy, "Brought by"), policeStation: some(input.policeStation, "Police station"),
    policeNumber: some(input.policeNumber, "Police number", 60), informedAt,
  };
  return getDb().$transaction(async (tx) => {
    await lock(tx, `medico-legal:${visitId}`);
    const current = await tx.medicoLegalCase.findUnique({ where: { visitId } });
    if ((current?.version ?? 0) !== input.version) throw new Invalid("Someone else saved this form. Reload to see it.");
    const saved = current
      ? await tx.medicoLegalCase.update({ where: { id: current.id }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } })
      : await tx.medicoLegalCase.create({ data: { ...data, visitId, patientId: visit.patientId, branchId: visit.branchId, number: await nextNumber(tx, visit.branchId, "MLC"), createdById: actor.userId } });
    if (!current) await setCaseType(tx, actor, visitId, "MEDICO_LEGAL");
    const fields = current ? (Object.keys(data) as (keyof typeof data)[]).filter((k) => String(current[k] ?? "") !== String(data[k] ?? "")) : undefined;
    await recordAudit({
      ...by(actor), action: current ? "medico_legal.updated" : "medico_legal.opened", outcome: "SUCCESS", entityType: "medico_legal_case", entityId: saved.id,
      patientId: visit.patientId, branchId: visit.branchId, metadata: fields ? { fields } : undefined,
    }, tx);
    await announce(tx, "queue", visit.branchId, visit.id);
    return saved;
  });
}
