/**
 * Complaints, suggestions, praise and ratings. The front desk and the wards write them down. The
 * Quality Officer, the Hospital Admin and Department Managers see that each complaint has somebody
 * who answers it in time; whoever it was given to sees it too, whatever their role.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { audit, departmentsHeld, holdsAt, isId, listed, namesOf, oneOf, optional, saveOnce, STALE } from "@/modules/access/input";
import { AccessDenied, auditDenied, requireAtBranch, type Actor } from "@/modules/access/service";
import { openDepartments } from "@/modules/organization/service";
import { patientLabels } from "@/modules/patients/service";
import { settingOf } from "@/modules/settings/service";
import { getDb } from "@/server/db/client";
import { nextNumber } from "@/server/db/number";

import { KIND_LABEL, OPEN_STATES } from "./policy";

type Branch = { id: string; hospitalId: string };

/** Everything for those who answer for the branch or a department; otherwise what one wrote down or was given. */
function concernWhere(actor: Actor, branch: Branch): Prisma.ConcernWhereInput {
  const own = [{ createdById: actor.userId }, { assignedToId: actor.userId }];
  if (!holdsAt(actor, "feedback", "update", branch)) return { branchId: branch.id, OR: own };
  const departments = departmentsHeld(actor, "feedback", "update", branch);
  return { branchId: branch.id, ...(departments ? { OR: [...own, { departmentId: { in: departments } }] } : {}) };
}
const mayHandle = (actor: Actor, c: { branch: Branch; departmentId: string | null; assignedToId: string | null }) => {
  if (c.assignedToId === actor.userId) return true;
  if (!holdsAt(actor, "feedback", "update", c.branch)) return false;
  const departments = departmentsHeld(actor, "feedback", "update", c.branch);
  return !departments || departments.includes(c.departmentId ?? "");
};

/** Somebody given a complaint opens this page without any feedback permission. */
export async function opensFeedback(actor: Actor, branch: Branch) {
  return holdsAt(actor, "feedback", "read", branch) || (await getDb().concern.count({ where: { branchId: branch.id, assignedToId: actor.userId } })) > 0;
}
async function branchFor(actor: Actor, branchId: string): Promise<Branch & { timezone: string }> {
  const branch = isId(branchId) ? await getDb().branch.findUnique({ where: { id: branchId }, select: { id: true, hospitalId: true, timezone: true } }) : null;
  if (!branch || !(await opensFeedback(actor, branch))) { await auditDenied(actor, "feedback", "read"); throw new AccessDenied(); }
  return branch;
}

export async function concerns(actor: Actor, branchId: string, filter: { closed?: boolean; mine?: boolean } = {}) {
  const branch = await branchFor(actor, branchId);
  const rows = await getDb().concern.findMany({
    where: { AND: [concernWhere(actor, branch), { status: filter.closed ? { in: ["RESOLVED", "CLOSED"] } : { in: OPEN_STATES } }, filter.mine ? { assignedToId: actor.userId } : {}] },
    orderBy: filter.closed ? { updatedAt: "desc" } : [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }], take: 100, include: { department: { select: { name: true } }, assignedTo: { select: { name: true } } },
  });
  return rows.map((r) => ({ ...r, late: !!r.dueAt && OPEN_STATES.includes(r.status) && r.dueAt < new Date() }));
}

export async function getConcern(actor: Actor, id: string) {
  const row = isId(id) ? await getDb().concern.findUnique({ where: { id }, include: { branch: { select: { id: true, hospitalId: true, timezone: true } }, department: { select: { name: true } }, assignedTo: { select: { id: true, name: true } }, concernEvents: { orderBy: { createdAt: "asc" } } } }) : null;
  if (!row || !(await getDb().concern.count({ where: { AND: [{ id }, concernWhere(actor, row.branch)] } }))) return null;
  const may = mayHandle(actor, row);
  const [labels, names, people] = await Promise.all([
    row.patientId ? patientLabels(actor, [row.patientId]).catch(() => new Map<string, { name: string; uhid: string }>()) : new Map<string, { name: string; uhid: string }>(), namesOf([row.createdById, row.resolvedById, ...row.concernEvents.map((e) => e.createdById)]), may ? peopleOf(row.branchId) : [],
  ]);
  return { ...row, patient: labels.get(row.patientId ?? "") ?? null, by: names.get(row.createdById ?? "") ?? "", events: row.concernEvents.map((e) => ({ ...e, by: names.get(e.createdById ?? "") ?? "" })), people, mayHandle: may, late: !!row.dueAt && OPEN_STATES.includes(row.status) && row.dueAt < new Date() };
}

/** Everyone with a role in the branch, to give a complaint to. Names only. */
const peopleOf = (branchId: string) => getDb().user.findMany({
  where: { status: "ACTIVE", userRoles: { some: { revokedAt: null, pendingApproval: false, OR: [{ branchId }, { department: { branchId } }, { hospital: { branches: { some: { id: branchId } } } }] } } }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 1000,
});

export interface ConcernInput { kind: string; category: string; departmentId: string; uhid: string; personName: string; phone: string; urgent: boolean; channel: string; description: string; requestKey: string }

async function about(branchId: string, uhid: string, departmentId: string) {
  if (departmentId && !(await openDepartments([branchId])).some((d) => d.id === departmentId)) throw new Invalid("Choose a department of this branch.");
  const patient = uhid.trim() ? await getDb().patient.findFirst({ where: { uhid: { equals: uhid.trim(), mode: "insensitive" } }, select: { id: true, mergedIntoId: true } }) : null;
  if (uhid.trim() && !patient) throw new Invalid("There is no patient with that Patient ID.");
  return { departmentId: departmentId || null, patientId: patient ? patient.mergedIntoId ?? patient.id : null };
}

export async function addConcern(actor: Actor, branchId: string, input: ConcernInput) {
  const branch = await requireAtBranch(actor, "feedback", "create", branchId);
  const kind = oneOf(KIND_LABEL, input.kind, "Choose complaint, suggestion or praise.");
  const place = { hospitalId: branch.hospitalId };
  const [categories, channels, hours] = await Promise.all([settingOf("feedback.categories", place), settingOf("feedback.channels", place), settingOf(input.urgent ? "feedback.urgentHours" : "feedback.answerHours", place)]);
  const personName = optional(input.personName, 120), phone = optional(input.phone, 20);
  if (phone && !/^[+\d][\d\s-]{6,}$/.test(phone)) throw new Invalid("Enter a phone number, digits only.");
  const data = {
    ...await about(branchId, input.uhid, input.departmentId), branchId, kind, category: listed(categories, input.category, "Choose what it is about."), channel: listed(channels, input.channel, "Choose how it came."), personName, phone, urgent: input.urgent,
    description: text(input.description, "What was said", 4000), dueAt: kind === "COMPLAINT" ? new Date(Date.now() + hours * 3_600_000) : null, requestKey: input.requestKey, createdById: actor.userId,
  };
  return saveOnce(input.requestKey, (tx) => tx.concern.findUnique({ where: { requestKey: input.requestKey } }), async (tx) => {
    const row = await tx.concern.create({ data: { ...data, number: await nextNumber(tx, branchId, "CMP"), concernEvents: { create: { type: "received", createdById: actor.userId } } } });
    await audit(tx, actor, "concern.received", "concern", row.id, row);
    return row;
  });
}

export type ConcernStep = "assign" | "note" | "resolve" | "reopen" | "close";
/** Resolving needs an answer in words; what was answered can be opened again when the person is not satisfied. */
export async function handleConcern(actor: Actor, id: string, input: { step: string; userId?: string; text?: string; version: number }) {
  const row = isId(id) ? await getDb().concern.findUnique({ where: { id }, include: { branch: { select: { id: true, hospitalId: true } } } }) : null;
  if (!row || !mayHandle(actor, row)) { await auditDenied(actor, "feedback", "update"); throw new AccessDenied(); }
  const open = OPEN_STATES.includes(row.status);
  let data: Prisma.ConcernUncheckedUpdateManyInput, type: string, note: string | null = optional(input.text, 2000);
  switch (input.step) {
    case "assign": {
      if (!open) throw new Invalid("This was already answered. Open it again first.");
      const person = (await peopleOf(row.branchId)).find((p) => p.id === input.userId);
      if (!person) throw new Invalid("Choose who looks into it.");
      if (person.id === row.assignedToId) throw new Invalid("They have it already.");
      [data, type, note] = [{ assignedToId: person.id, status: "IN_PROGRESS" }, "assigned", [person.name, note].filter(Boolean).join(": ")];
      break;
    }
    case "note":
      if (!open) throw new Invalid("This was already answered. Open it again first.");
      [data, type, note] = [{ status: "IN_PROGRESS" }, "note", text(input.text ?? "", "Note", 2000)];
      break;
    case "resolve":
      if (!open) throw new Invalid("This was already answered.");
      note = text(input.text ?? "", "What was found and answered", 2000);
      [data, type] = [{ status: "RESOLVED", resolution: note, resolvedAt: new Date(), resolvedById: actor.userId }, "resolved"];
      break;
    case "reopen":
      if (open) throw new Invalid("This is still open.");
      note = text(input.text ?? "", "Why it is opened again", 2000);
      [data, type] = [{ status: "IN_PROGRESS", resolution: null, resolvedAt: null, resolvedById: null, timesReopened: { increment: 1 }, dueAt: new Date(Date.now() + await settingOf("feedback.answerHours", { hospitalId: row.branch.hospitalId }) * 3_600_000) }, "reopened"];
      break;
    case "close":
      if (row.status !== "RESOLVED") throw new Invalid("Answer it first.");
      [data, type] = [{ status: "CLOSED" }, "closed"];
      break;
    default: throw new Invalid("Reload the page and try again.");
  }
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.concern.updateMany({ where: { id, version: input.version }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid(STALE);
    await tx.concernEvent.create({ data: { concernId: id, type, note, createdById: actor.userId } });
    await audit(tx, actor, `concern.${type}`, "concern", id, row);
  });
}

/** For the bell: given to this person and not answered. */
export const concernsOfMine = (actor: Actor, branchId: string) => getDb().concern.count({ where: { branchId, assignedToId: actor.userId, status: { in: OPEN_STATES } } });

// ───── Ratings ─────

export async function feedbackChoices(actor: Actor, branchId: string) {
  const branch = await requireAtBranch(actor, "feedback", "create", branchId), place = { hospitalId: branch.hospitalId };
  const [questions, categories, channels, departments] = await Promise.all([settingOf("feedback.questions", place), settingOf("feedback.categories", place), settingOf("feedback.channels", place), openDepartments([branchId])]);
  return { questions, categories, channels, departments: departments.map(({ id, name }) => ({ id, name })) };
}

export async function addRating(actor: Actor, branchId: string, input: { answers: { question: string; score: string }[]; departmentId: string; uhid: string; channel: string; comment: string; requestKey: string }) {
  const branch = await requireAtBranch(actor, "feedback", "create", branchId), place = { hospitalId: branch.hospitalId };
  const [questions, channels] = await Promise.all([settingOf("feedback.questions", place), settingOf("feedback.channels", place)]);
  // A person may leave out what they did not see.
  const answers = questions.flatMap((question) => {
    const given = input.answers.find((a) => a.question === question)?.score.trim() ?? "";
    if (!given) return [];
    if (!/^[1-5]$/.test(given)) throw new Invalid("Rate from 1 to 5.");
    return [{ question, score: Number(given) }];
  });
  if (!answers.length) throw new Invalid("Rate at least one question.");
  const average = Math.round((answers.reduce((t, a) => t + a.score, 0) / answers.length) * 100) / 100;
  const data = { ...await about(branchId, input.uhid, input.departmentId), branchId, channel: listed(channels, input.channel, "Choose how it came."), answers, average, comment: optional(input.comment, 2000), requestKey: input.requestKey, createdById: actor.userId };
  return saveOnce(input.requestKey, (tx) => tx.rating.findUnique({ where: { requestKey: input.requestKey } }), async (tx) => {
    const row = await tx.rating.create({ data });
    await audit(tx, actor, "rating.added", "rating", row.id, row);
    return row;
  });
}

/** The last 90 days, question by question. */
export async function ratingSummary(actor: Actor, branchId: string) {
  const branch = await requireAtBranch(actor, "feedback", "update", branchId), departments = departmentsHeld(actor, "feedback", "update", branch);
  const rows = await getDb().rating.findMany({ where: { branchId, createdAt: { gte: new Date(Date.now() - 90 * 86_400_000) }, ...(departments ? { departmentId: { in: departments } } : {}) }, orderBy: { createdAt: "desc" }, take: 5000, select: { id: true, answers: true, average: true, comment: true, createdAt: true, department: { select: { name: true } } } });
  const scores = new Map<string, number[]>();
  for (const r of rows) for (const a of r.answers as { question: string; score: number }[]) scores.set(a.question, [...(scores.get(a.question) ?? []), a.score]);
  const mean = (list: number[]) => Math.round((list.reduce((t, s) => t + s, 0) / list.length) * 10) / 10;
  return { count: rows.length, average: rows.length ? mean(rows.map((r) => Number(r.average))) : null, questions: [...scores].map(([question, list]) => ({ question, average: mean(list), answers: list.length })), comments: rows.filter((r) => r.comment).slice(0, 20) };
}
