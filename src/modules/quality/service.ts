/**
 * Infection control, staff exposure and quality audits. The Quality Officer and the Hospital Admin keep
 * the whole branch; doctors and nurses report, and see what they reported and what concerns their
 * own in-patients. Incidents stay with the wards (nursing).
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { audit, day, dayOf, departmentsHeld, holdsAt, isId, moment, namesOf, oneOf, optional, optionalDay, saveOnce, STALE, todayAt } from "@/modules/access/input";
import { AccessDenied, auditDenied, authorize, permits, requireAtBranch, type Actor } from "@/modules/access/service";
import { admissionInReach, admissionWhere } from "@/modules/inpatient/service";
import { openDepartments } from "@/modules/organization/service";
import { patientLabels } from "@/modules/patients/service";
import { settingOf } from "@/modules/settings/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

import { EXPOSURE_LABEL, INFECTION_LABEL, percent, type Answer } from "./policy";

type Branch = { id: string; hospitalId: string };
export const keepsQuality = (actor: Actor, branch: Branch) => holdsAt(actor, "quality", "update", branch);

async function departmentOf(branchId: string, id: string, required = false) {
  if (!id && !required) return null;
  if (!(await openDepartments([branchId])).some((d) => d.id === id)) throw new Invalid("Choose a department of this branch.");
  return id;
}

// ───── Infections ─────

async function infectionWhere(actor: Actor, branch: Branch): Promise<Prisma.InfectionCaseWhereInput> {
  if (keepsQuality(actor, branch)) return { branchId: branch.id };
  return { branchId: branch.id, OR: [{ createdById: actor.userId }, ...(permits(actor, "admission", "read") && permits(actor, "clinical-history", "read") ? [{ admission: admissionWhere(await authorize(actor, "admission", "read")) }] : [])] };
}

export async function infections(actor: Actor, branchId: string, closed = false) {
  const branch = await requireAtBranch(actor, "quality", "read", branchId);
  const rows = await getDb().infectionCase.findMany({
    where: { AND: [await infectionWhere(actor, branch), { closedAt: closed ? { not: null } : null }] }, orderBy: [{ onsetOn: "desc" }, { createdAt: "desc" }], take: 100,
    include: { department: { select: { name: true } }, admission: { select: { id: true, number: true, status: true } } },
  });
  const [labels, names] = await Promise.all([patientLabels(actor, rows.map((r) => r.patientId)), namesOf(rows.flatMap((r) => [r.createdById, r.closedById]))]);
  const keeps = keepsQuality(actor, branch);
  return rows.map((r) => ({ ...r, patient: labels.get(r.patientId) ?? null, by: names.get(r.createdById ?? "") ?? null, closedBy: names.get(r.closedById ?? "") ?? null, mayUpdate: !r.closedAt && (keeps || r.createdById === actor.userId), mayClose: !r.closedAt && keeps }));
}

export interface InfectionInput { kind: string; onsetOn: string; organism: string; multiResistant: boolean; isolation: boolean; details: string; notifiable: boolean; authorityToldOn: string; authorityReference: string }

function infectionData(input: InfectionInput, today: string) {
  const onsetOn = day(input.onsetOn, "Began on"), authorityToldOn = optionalDay(input.authorityToldOn, "Authority told on");
  if (dayOf(onsetOn) > today) throw new Invalid("The infection cannot have begun in the future.");
  if (authorityToldOn && (dayOf(authorityToldOn) > today || !input.notifiable)) throw new Invalid(input.notifiable ? "The day the authority was told is in the future." : 'Tick "must be reported to the health authority" as well.');
  return {
    kind: oneOf(INFECTION_LABEL, input.kind, "Choose the kind of infection."), onsetOn, organism: optional(input.organism, 200), multiResistant: input.multiResistant, isolation: input.isolation,
    details: text(input.details, "Details", 2000), notifiable: input.notifiable, authorityToldOn, authorityReference: authorityToldOn ? optional(input.authorityReference, 100) : null,
  };
}

/** From the ward by the admission, or by the Quality Officer with the Patient ID: then it belongs to the latest visit here. */
export async function reportInfection(actor: Actor, branchId: string, input: InfectionInput & { admissionId?: string; uhid?: string; requestKey: string }) {
  const branch = await requireAtBranch(actor, "quality", "create", branchId);
  let place: { patientId: string; visitId: string; admissionId: string | null; departmentId: string | null };
  if (input.admissionId) {
    if (!keepsQuality(actor, branch)) await authorize(actor, "clinical-history", "read");
    const a = await admissionInReach(actor, input.admissionId);
    if (a.branchId !== branch.id) throw new Invalid("This admission is at another branch.");
    place = { patientId: a.patientId, visitId: a.visitId, admissionId: a.id, departmentId: a.departmentId };
  } else {
    if (!keepsQuality(actor, branch)) throw new Invalid("Report an infection from the patient's admission.");
    const visit = await getDb().visit.findFirst({
      where: { branchId, status: { not: "CANCELLED" }, patient: { uhid: { equals: (input.uhid ?? "").trim(), mode: "insensitive" }, mergedIntoId: null } }, orderBy: { startedAt: "desc" },
      select: { id: true, patientId: true, admission: { select: { id: true, departmentId: true } }, encounters: { orderBy: { createdAt: "desc" }, take: 1, select: { departmentId: true } } },
    });
    if (!visit) throw new Invalid("No visit of a patient with that Patient ID at this branch.");
    place = { patientId: visit.patientId, visitId: visit.id, admissionId: visit.admission?.id ?? null, departmentId: visit.admission?.departmentId ?? visit.encounters[0]?.departmentId ?? null };
  }
  const data = infectionData(input, todayAt(branch.timezone));
  return saveOnce(input.requestKey, (tx) => tx.infectionCase.findUnique({ where: { requestKey: input.requestKey } }), async (tx) => {
    const row = await tx.infectionCase.create({ data: { ...data, ...place, branchId, number: await nextNumber(tx, branchId, "INF"), requestKey: input.requestKey, createdById: actor.userId } });
    await audit(tx, actor, "infection.reported", "infection_case", row.id, row);
    return row;
  });
}

async function caseFor(actor: Actor, id: string, closing: boolean) {
  const row = isId(id) ? await getDb().infectionCase.findUnique({ where: { id }, include: { branch: { select: { id: true, hospitalId: true, timezone: true } } } }) : null;
  if (!row) throw new Invalid("No such case.");
  if (!keepsQuality(actor, row.branch) && (closing || row.createdById !== actor.userId || !holdsAt(actor, "quality", "create", row.branch))) { await auditDenied(actor, "quality", "update"); throw new AccessDenied(); }
  return row;
}
export async function updateInfection(actor: Actor, id: string, input: InfectionInput & { version: number }) {
  const row = await caseFor(actor, id, false), data = infectionData(input, todayAt(row.branch.timezone));
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.infectionCase.updateMany({ where: { id, version: input.version, closedAt: null }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid(STALE);
    await audit(tx, actor, "infection.updated", "infection_case", id, row);
  });
}
export async function closeInfection(actor: Actor, id: string, input: { note: string; version: number }) {
  const row = await caseFor(actor, id, true), closeNote = text(input.note, "How it ended", 1000);
  if (row.notifiable && !row.authorityToldOn) throw new Invalid("The health authority has not been told yet. Write the day it was told first.");
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.infectionCase.updateMany({ where: { id, version: input.version, closedAt: null }, data: { closedAt: new Date(), closedById: actor.userId, closeNote, isolation: false, version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid(STALE);
    await audit(tx, actor, "infection.closed", "infection_case", id, row);
  });
}

/** Admissions to be nursed apart. For the ward and bed screens, whose readers have been checked. */
export async function inIsolation(admissionIds: string[]): Promise<Set<string>> {
  const rows = admissionIds.length ? await getDb().infectionCase.findMany({ where: { admissionId: { in: admissionIds }, isolation: true, closedAt: null }, select: { admissionId: true } }) : [];
  return new Set(rows.map((r) => r.admissionId!));
}

/** In-patients on an antibiotic for longer than the hospital's review time. Counted from the first prescription of that medicine in the stay. */
export async function antibioticsToReview(actor: Actor, branchId: string) {
  const branch = await requireAtBranch(actor, "quality", "update", branchId);
  const hours = await settingOf("quality.antibioticReviewHours", { hospitalId: branch.hospitalId });
  const rows = await getDb().$queryRaw<{ admissionId: string; number: string; patientId: string; medicine: string; since: Date }[]>`
    SELECT a."id" AS "admissionId", a."number", a."patientId", min(l."medicineName") AS "medicine", min(p."issuedAt") AS "since"
    FROM prescription_line l JOIN prescription p ON p."id" = l."prescriptionId" JOIN admission a ON a."id" = p."admissionId" JOIN item i ON i."id" = l."itemId"
    WHERE a."branchId" = ${branchId}::uuid AND a."status" = 'ADMITTED' AND i."isAntibiotic" AND p."issuedAt" IS NOT NULL
    GROUP BY a."id", i."id" HAVING bool_or(p."status" = 'ISSUED' AND l."stoppedAt" IS NULL) AND min(p."issuedAt") < now() - make_interval(hours => ${hours}::int)
    ORDER BY min(p."issuedAt") LIMIT 100`;
  const labels = await patientLabels(actor, rows.map((r) => r.patientId));
  return { hours, rows: rows.map((r) => ({ ...r, patient: labels.get(r.patientId) ?? null, days: Math.floor((Date.now() - r.since.getTime()) / 86_400_000) })) };
}

// ───── Staff exposed to infection ─────

/** Only the Quality Officer, the Hospital Admin and whoever reported it see who was exposed. */
export async function exposures(actor: Actor, branchId: string) {
  const branch = await requireAtBranch(actor, "quality", "read", branchId);
  const keeps = keepsQuality(actor, branch);
  const rows = await getDb().staffExposure.findMany({ where: { branchId, ...(keeps ? {} : { createdById: actor.userId }) }, orderBy: [{ closedAt: { sort: "desc", nulls: "first" } }, { occurredAt: "desc" }], take: 50, include: { department: { select: { name: true } } } });
  return rows.map((r) => ({ ...r, mayClose: keeps && !r.closedAt }));
}
export async function reportExposure(actor: Actor, branchId: string, input: { personName: string; departmentId: string; kind: string; occurredAt: string; description: string; actionTaken: string; followUpOn: string; requestKey: string }) {
  const branch = await requireAtBranch(actor, "quality", "create", branchId);
  const occurredAt = moment(input.occurredAt, branch.timezone, "When it happened");
  if (occurredAt.getTime() > Date.now() + 60_000) throw new Invalid("When it happened must be in the past.");
  const data = {
    branchId, departmentId: await departmentOf(branchId, input.departmentId), personName: text(input.personName, "Who was exposed", 120), kind: oneOf(EXPOSURE_LABEL, input.kind, "Choose how it happened."), occurredAt,
    description: text(input.description, "What happened", 2000), actionTaken: optional(input.actionTaken, 1000), followUpOn: optionalDay(input.followUpOn, "Follow-up on"), requestKey: input.requestKey, createdById: actor.userId,
  };
  return saveOnce(input.requestKey, (tx) => tx.staffExposure.findUnique({ where: { requestKey: input.requestKey } }), async (tx) => {
    const row = await tx.staffExposure.create({ data: { ...data, number: await nextNumber(tx, branchId, "EXP") } });
    await audit(tx, actor, "exposure.reported", "staff_exposure", row.id, { branchId });
    return row;
  });
}
export async function closeExposure(actor: Actor, id: string, input: { note: string; version: number }) {
  const row = isId(id) ? await getDb().staffExposure.findUnique({ where: { id }, select: { branchId: true } }) : null;
  if (!row) throw new Invalid("No such report.");
  await requireAtBranch(actor, "quality", "update", row.branchId);
  const closeNote = text(input.note, "How it ended", 1000);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.staffExposure.updateMany({ where: { id, version: input.version, closedAt: null }, data: { closedAt: new Date(), closeNote, version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid(STALE);
    await audit(tx, actor, "exposure.closed", "staff_exposure", id, row);
  });
}

// ───── Audits ─────

export async function auditTopics(actor: Actor, branchId: string) {
  const branch = await requireAtBranch(actor, "quality", "update", branchId);
  return getDb().auditTopic.findMany({ where: { hospitalId: branch.hospitalId }, orderBy: [{ isActive: "desc" }, { title: "asc" }] });
}

/** One question on each line. Audits already done keep the questions they were done with. */
export async function saveTopic(actor: Actor, branchId: string, input: { id?: string; title: string; questions: string; isActive: boolean; version: number }) {
  const branch = await requireAtBranch(actor, "quality", "update", branchId);
  const questions = [...new Set(input.questions.split("\n").map((q) => q.trim().slice(0, 200)).filter(Boolean))];
  if (!questions.length || questions.length > 50) throw new Invalid("Write from 1 to 50 questions, one on each line.");
  const data = { title: text(input.title, "Title", 120), questions, isActive: input.isActive };
  await getDb().$transaction(async (tx) => {
    await lock(tx, `audit-topics:${branch.hospitalId}`);
    if (await tx.auditTopic.count({ where: { hospitalId: branch.hospitalId, title: { equals: data.title, mode: "insensitive" }, ...(input.id ? { id: { not: input.id } } : {}) } })) throw new Invalid("There is a checklist with that title already.");
    if (input.id) {
      const { count } = await tx.auditTopic.updateMany({ where: { id: input.id, hospitalId: branch.hospitalId, version: input.version }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } });
      if (!count) throw new Invalid(STALE);
      return audit(tx, actor, "audit_topic.updated", "audit_topic", input.id, { branchId });
    }
    const row = await tx.auditTopic.create({ data: { ...data, hospitalId: branch.hospitalId, createdById: actor.userId } });
    await audit(tx, actor, "audit_topic.added", "audit_topic", row.id, { branchId });
  });
}

/** Audits of the branch, or of the departments where the person works. */
export async function audits(actor: Actor, branchId: string) {
  const branch = await requireAtBranch(actor, "quality", "read", branchId);
  const departments = departmentsHeld(actor, "quality", "read", branch), today = todayAt(branch.timezone);
  const rows = await getDb().qualityAudit.findMany({
    where: { branchId, ...(departments ? { departmentId: { in: departments } } : {}) }, orderBy: [{ doneOn: "desc" }, { createdAt: "desc" }], take: 50, include: { topic: { select: { title: true } }, department: { select: { name: true } } },
  });
  const keeps = keepsQuality(actor, branch);
  return rows.map((r) => ({ ...r, answers: r.answers as unknown as { question: string; answer: Answer }[], percent: percent(r.passed, r.asked), late: !!r.actionDueOn && !r.actionDoneAt && dayOf(r.actionDueOn) < today, mayFinish: keeps && !!r.action && !r.actionDoneAt }));
}

export interface AuditInput { topicId: string; departmentId: string; doneOn: string; answers: { question: string; answer: string }[]; finding: string; action: string; actionDueOn: string; requestKey: string }
export async function recordAuditOf(actor: Actor, branchId: string, input: AuditInput) {
  const branch = await requireAtBranch(actor, "quality", "update", branchId);
  const topic = isId(input.topicId) ? await getDb().auditTopic.findFirst({ where: { id: input.topicId, hospitalId: branch.hospitalId, isActive: true } }) : null;
  if (!topic) throw new Invalid("Choose a checklist.");
  const answers = topic.questions.map((question) => {
    const answer = input.answers.find((a) => a.question === question)?.answer;
    if (answer !== "YES" && answer !== "NO" && answer !== "NA") throw new Invalid(`Answer every question: ${question}`);
    return { question, answer };
  });
  const doneOn = day(input.doneOn, "Done on"), action = optional(input.action, 1000), actionDueOn = optionalDay(input.actionDueOn, "To be done by");
  if (dayOf(doneOn) > todayAt(branch.timezone)) throw new Invalid("The day of the audit is in the future.");
  if (actionDueOn && !action) throw new Invalid("Write what has to be done by that day.");
  if (answers.some((a) => a.answer === "NO") && !action) throw new Invalid("Something was answered no. Write what will be done about it.");
  const data = {
    branchId, topicId: topic.id, departmentId: (await departmentOf(branchId, input.departmentId, true))!, doneOn, answers, passed: answers.filter((a) => a.answer === "YES").length, asked: answers.filter((a) => a.answer !== "NA").length,
    finding: optional(input.finding, 2000), action, actionDueOn, requestKey: input.requestKey, createdById: actor.userId,
  };
  return saveOnce(input.requestKey, (tx) => tx.qualityAudit.findUnique({ where: { requestKey: input.requestKey } }), async (tx) => {
    const row = await tx.qualityAudit.create({ data: { ...data, number: await nextNumber(tx, branchId, "QA") } });
    await audit(tx, actor, "quality_audit.recorded", "quality_audit", row.id, { branchId });
    return row;
  });
}
export async function finishAction(actor: Actor, id: string, input: { note: string; version: number }) {
  const row = isId(id) ? await getDb().qualityAudit.findUnique({ where: { id }, select: { branchId: true, action: true } }) : null;
  if (!row?.action) throw new Invalid("No such audit.");
  await requireAtBranch(actor, "quality", "update", row.branchId);
  const actionNote = text(input.note, "What was done", 1000);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.qualityAudit.updateMany({ where: { id, version: input.version, actionDoneAt: null }, data: { actionDoneAt: new Date(), actionNote, version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid(STALE);
    await audit(tx, actor, "quality_audit.action_done", "quality_audit", id, row);
  });
}
