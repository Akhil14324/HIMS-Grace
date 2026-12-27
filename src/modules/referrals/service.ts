/**
 * Sending a patient to another department or doctor of the branch. Sending opens nothing but what
 * the sender chose to share. Accepting plans an encounter in the patient's open visit, and that is
 * what puts the patient under the receiving doctor's care.
 */
import "server-only";

import type { Prisma, RecordType } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { grantsFor } from "@/modules/access/policy";
import { auditDenied, authorize, type Actor } from "@/modules/access/service";
import { bookingChoices } from "@/modules/appointments/availability";
import { recordAudit } from "@/modules/audit/service";
import { clinicalVisits, encounterInReach, planEncounter, writableEncounter } from "@/modules/care/service";
import { announce } from "@/modules/events/service";
import { mustBeMine } from "@/modules/queue/service";
import { doctorsIn } from "@/modules/users/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
const URGENCY = ["ROUTINE", "URGENT", "EMERGENCY"] as const;

/** Kinds of document that may be sent along. */
const SHARED: Partial<Record<RecordType, string>> = {
  OP_NOTE: "Consultation note", LAB_REPORT: "Laboratory report", RADIOLOGY_REPORT: "Radiology report", DISCHARGE_SUMMARY: "Discharge summary",
};
const recordRow = {
  id: true, type: true, createdAt: true, department: { select: { name: true } }, serviceRequest: { select: { service: { select: { name: true } } } },
} satisfies Prisma.ClinicalRecordSelect;
const nameOf = (r: Prisma.ClinicalRecordGetPayload<{ select: typeof recordRow }>) =>
  [SHARED[r.type], r.serviceRequest?.service.name ?? r.department?.name].filter(Boolean).join(": ");

const shareable = async (actor: Actor, encounter: { id: string; patientId: string }): Promise<Prisma.ClinicalRecordWhereInput> => ({
  type: { in: Object.keys(SHARED) as RecordType[] }, visit: await clinicalVisits(actor), patient: { OR: [{ id: encounter.patientId }, { mergedIntoId: encounter.patientId }] },
  // This consultation's note counts too; the other doctor reads it once it is signed.
  OR: [{ encounterId: encounter.id }, { clinicalRecordVersions: { some: { status: "SIGNED" } } }],
});

/** Where the patient can be sent, and what can be sent along. */
export async function referralForm(actor: Actor, encounterId: string) {
  const encounter = await writableEncounter(actor, encounterId, "approve");
  const where = await shareable(actor, encounter);
  const [choices, records] = await Promise.all([
    bookingChoices(actor), getDb().clinicalRecord.findMany({ where, select: recordRow, orderBy: { createdAt: "desc" }, take: 12 }),
  ]);
  const doctors = choices.doctors.filter((d) => d.id !== actor.userId);
  const departments = choices.departments.filter((d) => d.branchId === encounter.branchId && doctors.some((o) => o.departmentId === d.id));
  return {
    departments: departments.map(({ id, name }) => ({ id, name })), doctors: doctors.filter((d) => departments.some((o) => o.id === d.departmentId)),
    records: records.map((r) => ({ id: r.id, name: nameOf(r), at: r.createdAt })),
  };
}

export interface NewReferral {
  encounterId: string;
  toDepartmentId: string;
  toDoctorId: string;
  reason: string;
  notes: string;
  urgency: string;
  recordIds: string[];
  requestKey: string;
}

export async function sendReferral(actor: Actor, input: NewReferral) {
  const encounter = await writableEncounter(actor, input.encounterId, "approve");
  mustBeMine(actor, encounter);
  if (encounter.status !== "IN_PROGRESS") throw new Invalid("A patient is referred during the consultation.");
  if (!uuid(input.requestKey)) throw new Invalid("Reload the page and try again.");
  const urgency = URGENCY.find((u) => u === input.urgency);
  if (!urgency) throw new Invalid("Choose how urgent it is.");
  const reason = text(input.reason, "Reason for the referral", 500);
  const department = uuid(input.toDepartmentId)
    ? await getDb().department.findFirst({ where: { id: input.toDepartmentId, branchId: encounter.branchId, isActive: true }, select: { id: true } }) : null;
  if (!department) throw new Invalid("Choose a department of this branch.");
  const doctors = await doctorsIn([department.id]);
  if (!doctors.length) throw new Invalid("That department has no doctor to answer. Choose another.");
  if (input.toDoctorId && !doctors.some((d) => d.id === input.toDoctorId)) throw new Invalid("Choose a doctor of that department.");
  if (input.toDoctorId === actor.userId) throw new Invalid("Choose another doctor.");
  if (department.id === encounter.departmentId && !input.toDoctorId) throw new Invalid("Within your own department, name the doctor.");
  const recordIds = [...new Set(input.recordIds)];
  if (recordIds.length && (!recordIds.every(uuid)
    || await getDb().clinicalRecord.count({ where: { AND: [{ id: { in: recordIds } }, await shareable(actor, encounter)] } }) < recordIds.length)) {
    throw new Invalid("Choose the records again.");
  }
  const requestKey = `${actor.userId}:${input.requestKey}`;
  return getDb().$transaction(async (tx) => {
    await lock(tx, "attend:" + encounter.patientId);
    const again = await tx.referral.findUnique({ where: { requestKey }, select: { id: true, number: true } });
    if (again) return again;
    const row = await tx.referral.create({
      data: {
        number: await nextNumber(tx, encounter.branchId, "REF"), patientId: encounter.patientId, visitId: encounter.visitId, encounterId: encounter.id, fromDoctorId: actor.userId,
        toDepartmentId: department.id, toDoctorId: input.toDoctorId || null, reason, notes: input.notes.trim().slice(0, 1000) || null, urgency, sharedRecordIds: recordIds, requestKey,
        createdById: actor.userId,
      },
      select: { id: true, number: true },
    });
    await recordAudit({ ...by(actor), action: "referral.sent", outcome: "SUCCESS", entityType: "referral", entityId: row.id, patientId: encounter.patientId, branchId: encounter.branchId }, tx);
    await announce(tx, "queue", encounter.branchId, row.id);
    return row;
  });
}

export const hasUnansweredReferral = async (visitId: string) => (await getDb().referral.count({ where: { visitId, status: "SENT" } })) > 0;

/** Departments in which the caller sees patients as a doctor. */
const ownDepartments = (actor: Actor) => [...new Set(grantsFor(actor.grants, "encounter", "approve").flatMap((g) => (g.departmentId ? [g.departmentId] : [])))];

const referralRow = {
  id: true, number: true, status: true, urgency: true, reason: true, notes: true, createdAt: true, answeredAt: true, answerNote: true, sharedRecordIds: true, toDoctorId: true, encounterId: true, version: true,
  resultEncounterId: true, patient: { select: { id: true, uhid: true, givenName: true, familyName: true, sex: true, dateOfBirth: true } }, visit: { select: { status: true, branch: { select: { timezone: true } } } },
  fromDoctor: { select: { name: true } }, encounter: { select: { department: { select: { name: true } }, diagnoses: { where: { status: "ACTIVE" }, select: { description: true }, orderBy: { rank: "asc" } } } },
  toDepartment: { select: { name: true } }, toDoctor: { select: { name: true } },
} satisfies Prisma.ReferralSelect;

/** Referrals waiting for an answer from the caller's departments, those addressed to the caller first. */
export async function incomingReferrals(actor: Actor) {
  await authorize(actor, "encounter", "approve");
  const rows = await getDb().referral.findMany({
    where: { toDepartmentId: { in: ownDepartments(actor) }, status: "SENT", fromDoctorId: { not: actor.userId } }, select: referralRow, orderBy: [{ urgency: "desc" }, { createdAt: "asc" }], take: 50,
  });
  // Read because the sender chose to share them, not because the reader could open the visit.
  const shared = new Map((await getDb().clinicalRecord.findMany({
    where: { id: { in: rows.flatMap((r) => r.sharedRecordIds) } },
    select: { ...recordRow, clinicalRecordVersions: { where: { status: "SIGNED" }, orderBy: { number: "desc" }, take: 1, select: { content: true } } },
  })).map((r) => [r.id, r]));
  await recordAudit({ ...by(actor), action: "referral.list", outcome: "SUCCESS", entityType: "referral", metadata: { results: rows.length } });
  return rows.map((r) => ({
    ...r, forMe: r.toDoctorId === actor.userId,
    records: r.sharedRecordIds.flatMap((id) => {
      const record = shared.get(id);
      return record ? [{ id, name: nameOf(record), at: record.createdAt, note: record.type === "OP_NOTE" ? record.clinicalRecordVersions[0]?.content ?? null : null, signed: record.clinicalRecordVersions.length > 0 }] : [];
    }),
  })).sort((a, b) => Number(b.forMe) - Number(a.forMe));
}
export type IncomingReferral = Awaited<ReturnType<typeof incomingReferrals>>[number];

/** Referrals of one encounter, or lately sent by the caller. */
export async function sentReferrals(actor: Actor, encounterId?: string) {
  await clinicalVisits(actor);
  if (encounterId && !(await encounterInReach(actor, encounterId))) return [];
  return getDb().referral.findMany({
    where: encounterId ? { encounterId } : { fromDoctorId: actor.userId, createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } },
    select: referralRow, orderBy: { createdAt: "desc" }, take: 20,
  });
}

/** Accepting returns the encounter to open. Any doctor of the department may answer. */
export async function answerReferral(actor: Actor, id: string, input: { accept: boolean; note: string }): Promise<{ encounterId: string | null }> {
  await authorize(actor, "encounter", "approve");
  const referral = uuid(id) ? await getDb().referral.findFirst({
    where: { id, toDepartmentId: { in: ownDepartments(actor) }, fromDoctorId: { not: actor.userId } }, include: { visit: { select: { branchId: true } }, toDoctor: { select: { name: true } } },
  }) : null;
  if (!referral) {
    await auditDenied(actor, "encounter", "approve");
    throw new Invalid("No such referral to your department.");
  }
  const { branchId } = referral.visit;
  const answerNote = input.accept ? input.note.trim().slice(0, 300) || null : text(input.note, "Reason for declining", 300);
  return getDb().$transaction(async (tx) => {
    await lock(tx, "attend:" + referral.patientId);
    let encounterId: string | null = null;
    if (input.accept) {
      // The visit it was sent from, or the one in which the patient came back.
      const open = await tx.visit.findMany({
        where: { patientId: referral.patientId, branchId, status: "OPEN" }, orderBy: { startedAt: "desc" },
        select: { id: true, encounters: { where: { departmentId: referral.toDepartmentId, status: { in: ["PLANNED", "IN_PROGRESS"] }, OR: [{ providerId: null }, { providerId: actor.userId }] }, select: { id: true }, take: 1 } },
      });
      const visit = open.find((v) => v.id === referral.visitId) ?? open[0];
      if (!visit) throw new Invalid("The patient's visit has ended. Ask Reception to check the patient in; then accept this referral.");
      encounterId = visit.encounters[0]?.id ?? (await planEncounter(tx, actor, {
        visitId: visit.id, patientId: referral.patientId, branchId, departmentId: referral.toDepartmentId, providerId: actor.userId,
      })).id;
    }
    const { count } = await tx.referral.updateMany({
      where: { id, status: "SENT" },
      data: {
        status: input.accept ? "ACCEPTED" : "DECLINED", answeredById: actor.userId, answeredAt: new Date(), answerNote, resultEncounterId: encounterId, version: { increment: 1 }, updatedById: actor.userId,
      },
    });
    if (!count) throw new Invalid("This referral has already been answered.");
    await recordAudit({
      ...by(actor), action: input.accept ? "referral.accepted" : "referral.declined", outcome: "SUCCESS", entityType: "referral", entityId: id, patientId: referral.patientId, branchId,
    }, tx);
    await announce(tx, "queue", branchId, id);
    return { encounterId };
  });
}
