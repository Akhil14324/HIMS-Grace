/**
 * Blood storage. The laboratory keeps bags received from a licensed blood bank, tests the patient's
 * group, matches, and gives bags out; the ward transfuses and reports reactions. Donors are not
 * recorded: collecting blood needs a licence of its own.
 */
import "server-only";

import type { BloodComponent, Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { audit, holdsAt, isId, moment, oneOf, optional, optionalDay, saveOnce, STALE, whole, type Tx } from "@/modules/access/input";
import { encounterWhere, grantsFor } from "@/modules/access/policy";
import { AccessDenied, auditDenied, authorize, permits, requireAtBranch, type Actor } from "@/modules/access/service";
import { openAccount, payerAt, postCharge, reverseCharge } from "@/modules/billing/accounts";
import { encounterInReach, writableEncounter } from "@/modules/care/service";
import { announce } from "@/modules/events/service";
import { ageOn, CHILD_UNDER } from "@/modules/patients/policy";
import { getPatient, patientLabels, patientWorkState } from "@/modules/patients/service";
import { pricesOf } from "@/modules/pricing/service";
import { settingOf } from "@/modules/settings/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

import { COMPONENT_LABEL, GROUP_LABEL, needsMatch, serviceCode, suits } from "./policy";

const OUT = { returnedAt: null, finishedAt: null };
type Branch = { id: string; hospitalId: string };
/** The people of the laboratory who keep the blood. */
export const keepsBlood = (actor: Actor, branch: Branch) => holdsAt(actor, "blood", "update", branch);
export const seesBlood = (actor: Actor) => permits(actor, "blood", "read");

// ───── Stock ─────

export async function bloodStock(actor: Actor, branchId: string) {
  const branch = await requireAtBranch(actor, "blood", "read", branchId);
  const [units, soonDays] = await Promise.all([
    getDb().bloodUnit.findMany({
      where: { branchId, status: { in: ["AVAILABLE", "RESERVED"] } }, orderBy: [{ expiresAt: "asc" }, { number: "asc" }], take: 500,
      select: { id: true, number: true, source: true, component: true, group: true, expiresAt: true, volumeMl: true, status: true, version: true, request: { select: { id: true, number: true } } },
    }),
    settingOf("blood.nearExpiryDays", { hospitalId: branch.hospitalId }),
  ]);
  const now = Date.now();
  return units.map((u) => ({ ...u, expired: u.expiresAt.getTime() <= now, soon: u.expiresAt.getTime() - now <= soonDays * 86_400_000 }));
}

export interface NewUnit { branchId: string; number: string; source: string; component: string; group: string; collectedOn: string; expiresOn: string; volumeMl: string; tested: boolean }

export async function receiveUnit(actor: Actor, input: NewUnit) {
  const branch = await requireAtBranch(actor, "blood", "update", input.branchId);
  const component = oneOf(COMPONENT_LABEL, input.component, "Choose what kind of blood it is.");
  const data = {
    branchId: branch.id, number: text(input.number, "Bag number", 60).toUpperCase(), source: text(input.source, "Blood bank it came from", 120), component,
    group: oneOf(GROUP_LABEL, input.group, "Choose the blood group on the bag."), collectedOn: optionalDay(input.collectedOn, "Collected on"),
    // Good until the end of the day printed on the bag.
    expiresAt: new Date(moment(`${input.expiresOn}T00:00`, branch.timezone, "Expiry").getTime() + 86_400_000 - 1), volumeMl: input.volumeMl.trim() ? whole(input.volumeMl, "Volume in ml", 1, 1000) : null,
    testedBySupplier: input.tested, createdById: actor.userId,
  };
  if (!input.tested) throw new Invalid("Only blood that the blood bank has tested for infections may be kept. Tick it once you have seen the certificate.");
  if (data.expiresAt <= new Date()) throw new Invalid("This bag has expired.");
  if (data.collectedOn && data.collectedOn > new Date()) throw new Invalid("The day of collection is in the future.");
  return getDb().$transaction(async (tx) => {
    await lock(tx, `blood-unit:${branch.id}:${data.number}`);
    if (await tx.bloodUnit.count({ where: { branchId: branch.id, number: data.number, source: data.source, component } })) throw new Invalid("This bag is already recorded.");
    await priceEntries(tx, actor);
    const unit = await tx.bloodUnit.create({ data });
    await audit(tx, actor, "blood.unit_received", "blood_unit", unit.id, { branchId: branch.id });
    await announce(tx, "blood", branch.id, unit.id);
    return unit;
  });
}

/** One service for each kind of blood, so that its price can be set like any other. */
async function priceEntries(tx: Tx, actor: Actor) {
  const moduleOf = await tx.module.findUnique({ where: { code: "blood-bank" }, select: { id: true } });
  if (!moduleOf) return;
  await tx.service.createMany({ skipDuplicates: true, data: (Object.keys(COMPONENT_LABEL) as BloodComponent[]).map((c) => ({
    code: serviceCode(c), name: `${COMPONENT_LABEL[c]}, one bag`, moduleId: moduleOf.id, category: "BLOOD", billHeading: "SERVICE" as const, quantityEditable: false, createdById: actor.userId,
  })) });
}

async function heldUnit(tx: Tx, id: string) {
  await lock(tx, `blood-bag:${id}`);
  const unit = isId(id) ? await tx.bloodUnit.findUnique({ where: { id } }) : null;
  if (!unit) throw new Invalid("No such bag.");
  return unit;
}
const putUnit = (tx: Tx, actor: Actor, id: string, data: Prisma.BloodUnitUncheckedUpdateInput) => tx.bloodUnit.update({ where: { id }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } });

export async function discardUnit(actor: Actor, id: string, input: { reason: string; version: number }) {
  const found = isId(id) ? await getDb().bloodUnit.findUnique({ where: { id }, select: { branchId: true } }) : null;
  if (!found) throw new Invalid("No such bag.");
  await requireAtBranch(actor, "blood", "update", found.branchId);
  const reason = text(input.reason, "Why it is discarded", 300);
  await getDb().$transaction(async (tx) => {
    const unit = await heldUnit(tx, id);
    if (unit.version !== input.version) throw new Invalid(STALE);
    if (unit.status !== "AVAILABLE" && unit.status !== "RESERVED") throw new Invalid("Only a bag in stock can be discarded.");
    await putUnit(tx, actor, id, { status: "DISCARDED", discardReason: reason, requestId: null });
    await audit(tx, actor, "blood.unit_discarded", "blood_unit", id, unit);
    await announce(tx, "blood", unit.branchId, id);
  });
}

// ───── Requests ─────

export interface NewBloodRequest { encounterId: string; component: string; units: string; urgency: string; reason: string; neededAt: string; requestKey: string }
const URGENCY = { ROUTINE: "Routine", URGENT: "Urgent", EMERGENCY: "Emergency" };

/** Only a doctor of the patient asks for blood. */
export async function requestBlood(actor: Actor, input: NewBloodRequest) {
  await authorize(actor, "blood", "create");
  const e = await writableEncounter(actor, input.encounterId, "approve");
  const branch = await requireAtBranch(actor, "blood", "create", e.branchId);
  if (e.status !== "IN_PROGRESS" && e.status !== "PLANNED") throw new Invalid("This visit has ended.");
  const data = {
    patientId: e.patientId, visitId: e.visitId, encounterId: e.id, branchId: e.branchId, component: oneOf(COMPONENT_LABEL, input.component, "Choose what is needed."),
    units: whole(input.units, "Number of bags", 1, 20), urgency: oneOf(URGENCY, input.urgency, "Choose how urgent it is."), reason: text(input.reason, "Reason", 500),
    neededAt: input.neededAt ? moment(input.neededAt, branch.timezone, "Needed by") : null, orderedById: actor.userId, requestKey: input.requestKey, createdById: actor.userId,
  };
  return saveOnce(input.requestKey, (tx) => tx.bloodRequest.findUnique({ where: { requestKey: input.requestKey } }), async (tx) => {
    if (!(await patientWorkState(e.patientId, new Date(), tx)).open) throw new Invalid("This patient record is closed. Open the current record.");
    const row = await tx.bloodRequest.create({ data: { ...data, number: await nextNumber(tx, e.branchId, "BLR") } });
    await audit(tx, actor, "blood.requested", "blood_request", row.id, row);
    await announce(tx, "blood", e.branchId, row.id);
    return row;
  });
}

/** The laboratory sees the branch's requests; doctors and nurses those of patients in their care. */
async function requestWhere(actor: Actor, branch: Branch): Promise<Prisma.BloodRequestWhereInput> {
  if (keepsBlood(actor, branch)) return { branchId: branch.id };
  if (!permits(actor, "encounter", "read")) return { id: { in: [] } };
  return { branchId: branch.id, encounter: encounterWhere(await authorize(actor, "encounter", "read")) };
}

export async function bloodRequests(actor: Actor, branchId: string, done = false) {
  const branch = await requireAtBranch(actor, "blood", "read", branchId);
  const rows = await getDb().bloodRequest.findMany({
    where: { AND: [await requestWhere(actor, branch), { status: done ? { not: "REQUESTED" } : "REQUESTED" }] }, orderBy: done ? { createdAt: "desc" } : [{ urgency: "desc" }, { createdAt: "asc" }], take: 100,
    include: { orderedBy: { select: { name: true } }, encounter: { select: { department: { select: { name: true } } } }, bloodIssues: { where: { returnedAt: null }, select: { finishedAt: true } }, bloodUnits: { where: { status: "RESERVED" }, select: { id: true } } },
  });
  const labels = await patientLabels(actor, rows.map((r) => r.patientId));
  return rows.map((r) => ({ ...r, patient: labels.get(r.patientId) ?? null }));
}

const detail = {
  branch: { select: { id: true, hospitalId: true, timezone: true, name: true } }, orderedBy: { select: { name: true } }, encounter: { select: { department: { select: { name: true } } } },
  crossmatches: { orderBy: { createdAt: "desc" }, include: { unit: { select: { number: true, group: true, component: true } }, testedBy: { select: { name: true } } } },
  bloodIssues: { orderBy: { createdAt: "asc" }, include: { unit: true, issuedBy: { select: { name: true } } } },
} satisfies Prisma.BloodRequestInclude;

async function requestInReach(actor: Actor, id: string) {
  await authorize(actor, "blood", "read");
  const row = isId(id) ? await getDb().bloodRequest.findUnique({ where: { id }, include: detail }) : null;
  if (!row) return null;
  if (keepsBlood(actor, row.branch)) return row;
  return permits(actor, "encounter", "read") && await encounterInReach(actor, row.encounterId) ? row : null;
}

const matchedSince = async (hospitalId: string, db?: Tx) => new Date(Date.now() - (await settingOf("blood.matchHours", { hospitalId }, db)) * 3_600_000);

export async function getBloodRequest(actor: Actor, id: string) {
  const row = await requestInReach(actor, id);
  if (!row) return null;
  const keeps = keepsBlood(actor, row.branch);
  const ward = permits(actor, "encounter", "update", { branchId: row.branchId, hospitalId: row.branch.hospitalId }) || grantsFor(actor.grants, "encounter", "update").some((g) => g.branchId === row.branchId);
  const [labels, stock, consent, since, earlier, checkers, reserved] = await Promise.all([
    patientLabels(actor, [row.patientId]),
    keeps ? getDb().bloodUnit.findMany({ where: { branchId: row.branchId, component: row.component, status: "AVAILABLE", expiresAt: { gt: new Date() } }, orderBy: { expiresAt: "asc" }, take: 200 }) : [],
    bloodConsent(row.visitId), matchedSince(row.branch.hospitalId), earlierGroup(row.patientId, row.id),
    ward ? bedsideStaff(row.branchId) : [],
    getDb().bloodUnit.findMany({ where: { requestId: row.id, status: "RESERVED" }, orderBy: { expiresAt: "asc" } }),
  ]);
  return {
    ...row, patient: labels.get(row.patientId) ?? null, keeps, ward: ward && !keeps, consent, earlier,
    doctor: permits(actor, "blood", "create"), mayOverrule: holdsAt(actor, "blood", "approve", row.branch),
    stock: stock.map((u) => ({ ...u, verdict: suits(u.component, u.group, row.patientGroup) })).filter((u) => u.verdict !== "NEVER")
      // The patient's own group first and O negative last, because it is kept for emergencies. Within a group the first to expire.
      .sort((a, b) => rank(a.group, row.patientGroup) - rank(b.group, row.patientGroup)),
    reserved: reserved.map((u) => ({ ...u, matched: row.crossmatches.some((c) => c.unitId === u.id && c.compatible && c.createdAt >= since) })),
    checkers: checkers.filter((c) => c.id !== actor.userId),
  };
}

const rank = (unit: string, patient: string | null) => (unit === patient ? 0 : unit === "O_NEG" ? 2 : 1);

/** Doctors and nurses of the branch, for the second check at the bedside. */
async function bedsideStaff(branchId: string) {
  const rows = await getDb().user.findMany({
    where: { status: "ACTIVE", userRoles: { some: { revokedAt: null, pendingApproval: false, role: { code: { in: ["DOCTOR", "NURSE"] } }, OR: [{ branchId }, { department: { branchId } }] } } }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 500,
  });
  return rows;
}

async function heldRequest(tx: Tx, id: string) {
  await lock(tx, `blood-request:${id}`);
  const row = await tx.bloodRequest.findUniqueOrThrow({ where: { id }, include: { branch: { select: { id: true, hospitalId: true } } } });
  if (row.status !== "REQUESTED") throw new Invalid("This request is closed.");
  return row;
}
async function keeperOf(actor: Actor, id: string) {
  const row = await requestInReach(actor, id);
  if (!row) throw new Invalid("No such request.");
  await requireAtBranch(actor, "blood", "update", row.branchId);
  return row;
}
const touched = async (tx: Tx, actor: Actor, action: string, r: { id: string; branchId: string; patientId: string }, metadata?: Prisma.InputJsonValue) => {
  await audit(tx, actor, action, "blood_request", r.id, r, metadata);
  await announce(tx, "blood", r.branchId, r.id);
};

const earlierGroup = async (patientId: string, exceptId: string, db: Tx = getDb()) =>
  (await db.bloodRequest.findFirst({ where: { patient: { OR: [{ id: patientId }, { mergedIntoId: patientId }] }, id: { not: exceptId }, patientGroup: { not: null } }, orderBy: { groupTestedAt: "desc" }, select: { patientGroup: true } }))?.patientGroup ?? null;

/** From a sample taken for this request. A result that differs from an earlier one is a warning of a mix-up. */
export async function recordGroup(actor: Actor, id: string, input: { group: string; confirmed: boolean; version: number }) {
  const row = await keeperOf(actor, id);
  const group = oneOf(GROUP_LABEL, input.group, "Choose the patient's blood group.");
  await getDb().$transaction(async (tx) => {
    const r = await heldRequest(tx, id);
    if (r.version !== input.version) throw new Invalid(STALE);
    if (await tx.bloodIssue.count({ where: { requestId: id, returnedAt: null } })) throw new Invalid("Blood was already given out on this request, so its group cannot change.");
    const earlier = await earlierGroup(r.patientId, id, tx) ?? r.patientGroup;
    if (earlier && earlier !== group && !(input.confirmed && holdsAt(actor, "blood", "approve", row.branch))) {
      throw new Invalid(`An earlier test says ${GROUP_LABEL[earlier]}. Take a new sample and test again. If both agree, a Pathologist confirms the new group.`);
    }
    // Bags kept for another group are not kept any longer.
    if (r.patientGroup && r.patientGroup !== group) await tx.bloodUnit.updateMany({ where: { requestId: id, status: "RESERVED" }, data: { status: "AVAILABLE", requestId: null, version: { increment: 1 } } });
    await tx.bloodRequest.update({ where: { id }, data: { patientGroup: group, groupTestedById: actor.userId, groupTestedAt: new Date(), version: { increment: 1 }, updatedById: actor.userId } });
    await touched(tx, actor, "blood.group_tested", r);
  });
}

/** Keeps a bag for the patient. A bag with red cells is matched first; one that does not match goes back into stock. */
export async function reserveUnit(actor: Actor, id: string, input: { unitId: string; result: string; note?: string }) {
  await keeperOf(actor, id);
  return getDb().$transaction(async (tx) => {
    const r = await heldRequest(tx, id);
    const unit = await heldUnit(tx, input.unitId);
    if (unit.branchId !== r.branchId || unit.component !== r.component) throw new Invalid("Choose a bag from the list.");
    if (unit.status !== "AVAILABLE" && !(unit.status === "RESERVED" && unit.requestId === id)) throw new Invalid("This bag was taken in the meantime. Choose another.");
    if (unit.expiresAt <= new Date()) throw new Invalid("This bag has expired.");
    if (!r.patientGroup) throw new Invalid("Test the patient's blood group first.");
    if (suits(unit.component, unit.group, r.patientGroup) === "NEVER") throw new Invalid(`${GROUP_LABEL[unit.group]} must not be given to a patient who is ${GROUP_LABEL[r.patientGroup]}.`);
    const matching = needsMatch(unit.component);
    if (matching && input.result !== "yes" && input.result !== "no") throw new Invalid("Enter the result of the cross-match.");
    const fits = !matching || input.result === "yes";
    if (matching) await tx.crossmatch.create({ data: { requestId: id, unitId: unit.id, compatible: fits, note: optional(input.note), testedById: actor.userId, createdById: actor.userId } });
    await putUnit(tx, actor, unit.id, fits ? { status: "RESERVED", requestId: id } : { status: "AVAILABLE", requestId: null });
    await touched(tx, actor, fits ? "blood.unit_reserved" : "blood.unit_incompatible", r, { unitId: unit.id });
    return fits;
  });
}

export async function releaseUnit(actor: Actor, id: string, unitId: string) {
  await keeperOf(actor, id);
  await getDb().$transaction(async (tx) => {
    const r = await heldRequest(tx, id), unit = await heldUnit(tx, unitId);
    if (unit.status !== "RESERVED" || unit.requestId !== id) throw new Invalid("This bag is not kept for this patient.");
    await putUnit(tx, actor, unitId, { status: "AVAILABLE", requestId: null });
    await touched(tx, actor, "blood.unit_released", r, { unitId });
  });
}

/**
 * Hands a bag to the ward and charges it. Without a tested group and a cross-match only in an
 * emergency that the doctor declared, with a reason, and only blood that suits everybody.
 * Returns a note when the kind of blood has no price.
 */
export async function issueUnit(actor: Actor, id: string, input: { unitId: string; takenBy: string; reason: string }) {
  await keeperOf(actor, id);
  const takenBy = text(input.takenBy, "Who takes the bag to the ward", 120), reason = optional(input.reason);
  // One bag is given out once, so a second press finds it gone and is told so.
  return getDb().$transaction(async (tx) => {
    const r = await heldRequest(tx, id), unit = await heldUnit(tx, input.unitId);
    if (unit.branchId !== r.branchId || unit.component !== r.component || !(unit.status === "AVAILABLE" || (unit.status === "RESERVED" && unit.requestId === id))) throw new Invalid("This bag is not free. Reload the page.");
    if (unit.expiresAt <= new Date()) throw new Invalid("This bag has expired.");
    const verdict = suits(unit.component, unit.group, r.patientGroup);
    if (verdict === "NEVER") throw new Invalid(r.patientGroup ? `${GROUP_LABEL[unit.group]} must not be given to a patient who is ${GROUP_LABEL[r.patientGroup]}.` : "The patient's group is not tested yet. Until then only O red cells or AB plasma may be given.");
    const matched = !needsMatch(unit.component) || !!(await tx.crossmatch.findFirst({ where: { requestId: id, unitId: unit.id, compatible: true, createdAt: { gte: await matchedSince(r.branch.hospitalId, tx) } }, select: { id: true } }));
    const early = !r.patientGroup || !matched;
    if (early && r.urgency !== "EMERGENCY") throw new Invalid(r.patientGroup ? "Match this bag with the patient's blood first." : "Test the patient's blood group first.");
    if ((early || verdict === "REASON") && !reason) throw new Invalid(early ? "Write why the blood is given out before it is tested and matched." : "The groups differ. Write why this bag is given.");
    if (await tx.crossmatch.count({ where: { requestId: id, unitId: unit.id, compatible: false } }) && !matched) throw new Invalid("This bag did not match the patient's blood.");
    await putUnit(tx, actor, unit.id, { status: "ISSUED", requestId: id });
    const issue = await tx.bloodIssue.create({ data: { number: await nextNumber(tx, r.branchId, "BLI"), requestId: id, unitId: unit.id, issuedById: actor.userId, takenBy, exceptionReason: early || verdict === "REASON" ? reason : null, createdById: actor.userId } });
    const priced = await charge(tx, actor, r, issue.id, unit.component);
    await touched(tx, actor, "blood.issued", r, { issueId: issue.id, early });
    return { id: issue.id, number: issue.number, priced };
  });
}

async function charge(tx: Tx, actor: Actor, r: { visitId: string; patientId: string; branchId: string; orderedById: string; branch: { hospitalId: string }; encounterId: string }, issueId: string, component: BloodComponent) {
  const service = await tx.service.findUnique({ where: { code: serviceCode(component) } });
  if (!service) return false;
  const account = await openAccount(tx, actor.userId, { id: r.visitId, patientId: r.patientId, branchId: r.branchId });
  const payer = await payerAt(account.id, new Date(), tx);
  const price = (await pricesOf({ serviceIds: [service.id] }, { hospitalId: r.branch.hospitalId, branchId: r.branchId, payerId: payer?.payerId }, tx)).get(service.id);
  if (!price) return false;
  const { departmentId } = await tx.encounter.findUniqueOrThrow({ where: { id: r.encounterId }, select: { departmentId: true } });
  await postCharge(tx, actor.userId, { accountId: account.id, kind: "SERVICE", heading: service.billHeading, description: service.name, serviceId: service.id, unitPrice: price, taxPercent: service.taxPercent, departmentId, source: { type: "blood_issue", id: issueId } });
  return true;
}

async function heldIssue(tx: Tx, id: string) {
  await lock(tx, `blood-issue:${id}`);
  const issue = await tx.bloodIssue.findUniqueOrThrow({ where: { id }, include: { request: { include: { branch: { select: { hospitalId: true } } } }, unit: true } });
  if (issue.returnedAt) throw new Invalid("This bag was taken back.");
  return issue;
}
async function issueFor(actor: Actor, id: string) {
  const issue = isId(id) ? await getDb().bloodIssue.findUnique({ where: { id }, select: { id: true, requestId: true } }) : null;
  const request = issue && await requestInReach(actor, issue.requestId);
  if (!request) throw new Invalid("No such bag.");
  return request;
}

/** Not used after all. Soon enough it goes back into stock; later it is discarded. The charge is taken back. */
export async function takeBackUnit(actor: Actor, issueId: string, reasonTyped: string): Promise<"stock" | "discarded"> {
  const request = await issueFor(actor, issueId);
  await requireAtBranch(actor, "blood", "update", request.branchId);
  const reason = text(reasonTyped, "Why it comes back", 300);
  return getDb().$transaction(async (tx) => {
    const issue = await heldIssue(tx, issueId);
    if (issue.startedAt) throw new Invalid("The transfusion was started, so the bag cannot come back.");
    const minutes = await settingOf("blood.returnMinutes", { hospitalId: request.branch.hospitalId }, tx);
    const good = Date.now() - issue.createdAt.getTime() <= minutes * 60_000 && issue.unit.expiresAt > new Date();
    await tx.bloodIssue.update({ where: { id: issueId }, data: { returnedAt: new Date(), returnReason: reason, version: { increment: 1 }, updatedById: actor.userId } });
    await putUnit(tx, actor, issue.unitId, good ? { status: "AVAILABLE", requestId: null } : { status: "DISCARDED", requestId: null, discardReason: `Came back after more than ${minutes} minutes` });
    const posted = await tx.charge.findFirst({ where: { sourceType: "blood_issue", sourceId: issueId, reversesId: null }, select: { id: true } });
    if (posted) await reverseCharge(tx, actor.userId, posted.id, { reason: "The bag came back unused", source: { type: "blood_issue_returned", id: issueId } });
    await touched(tx, actor, "blood.unit_returned", issue.request, { issueId, discarded: !good });
    return good ? "stock" : "discarded";
  });
}

// ───── At the bedside ─────

const bloodConsent = (visitId: string, db: Tx = getDb()) => db.procedureConsent.findFirst({ where: { visitId, kind: "BLOOD" }, orderBy: { createdAt: "desc" }, select: { id: true, createdAt: true, givenBy: true, obtainedBy: { select: { name: true } } } });

/** Taken by the doctor who asks for the blood, or another doctor of the patient. */
export async function giveBloodConsent(actor: Actor, requestId: string, input: { giver: string; language: string; explained: boolean }) {
  const r = await requestInReach(actor, requestId);
  if (!r) throw new Invalid("No such request.");
  await authorize(actor, "blood", "create");
  await writableEncounter(actor, r.encounterId, "approve");
  if (!input.explained) throw new Invalid("Explain the benefits, risks and alternatives first, and tick that this was done.");
  const patient = await getPatient(actor, r.patientId);
  if (!patient) throw new AccessDenied();
  const guardian = input.giver === "PATIENT" ? null : patient.contacts.find((c) => c.id === input.giver && c.isGuardian);
  if (input.giver !== "PATIENT" && !guardian) throw new Invalid("Choose who gives consent. A guardian is added on the patient's record.");
  if (!guardian && patient.dateOfBirth && ageOn(patient.dateOfBirth, new Date()) < CHILD_UNDER) throw new Invalid(`A patient under ${CHILD_UNDER} needs a guardian's consent.`);
  await getDb().$transaction(async (tx) => {
    await lock(tx, `blood-consent:${r.visitId}`);
    if (await bloodConsent(r.visitId, tx)) return;
    const row = await tx.procedureConsent.create({ data: { patientId: r.patientId, visitId: r.visitId, kind: "BLOOD", procedure: "Transfusion of blood or blood components", language: text(input.language, "Language", 60), risksExplained: true, givenBy: guardian ? "GUARDIAN" : "PATIENT", contactId: guardian?.id ?? null, obtainedById: actor.userId, createdById: actor.userId } });
    await touched(tx, actor, "blood.consent", r, { consentId: row.id });
  });
}

async function atBedside(actor: Actor, issueId: string) {
  const request = await issueFor(actor, issueId);
  await writableEncounter(actor, request.encounterId, "update");
  return request;
}

/** Two people compare the bag, the wristband and the slip. */
export async function startTransfusion(actor: Actor, issueId: string, input: { checkedById: string; sameNumber: string }) {
  const request = await atBedside(actor, issueId);
  if (input.checkedById === actor.userId || !(await bedsideStaff(request.branchId)).some((p) => p.id === input.checkedById)) throw new Invalid("Choose the second doctor or nurse who checked the bag with you.");
  await getDb().$transaction(async (tx) => {
    const issue = await heldIssue(tx, issueId);
    if (issue.startedAt) throw new Invalid("This transfusion was already started.");
    if (input.sameNumber.trim().toUpperCase() !== issue.unit.number) throw new Invalid("That is not the number of this bag. Do not start. Compare the bag, the slip and the patient again.");
    if (issue.unit.expiresAt <= new Date()) throw new Invalid("This bag has expired. Do not use it.");
    if (issue.request.urgency !== "EMERGENCY" && !(await bloodConsent(issue.request.visitId, tx))) throw new Invalid("The consent for the transfusion is not recorded yet. A doctor records it above.");
    await tx.bloodIssue.update({ where: { id: issueId }, data: { startedAt: new Date(), startedById: actor.userId, checkedById: input.checkedById, version: { increment: 1 }, updatedById: actor.userId } });
    await touched(tx, actor, "blood.started", issue.request, { issueId, checkedById: input.checkedById });
  });
}

export async function finishTransfusion(actor: Actor, issueId: string, input: { givenMl: string; reaction: string; details: string }) {
  await atBedside(actor, issueId);
  if (input.reaction !== "yes" && input.reaction !== "no") throw new Invalid("Say whether there was a reaction.");
  const reaction = input.reaction === "yes", details = reaction ? text(input.details, "What happened, and what was done", 1000) : null;
  const givenMl = input.givenMl.trim() ? whole(input.givenMl, "Amount given in ml", 0, 1000) : null;
  await getDb().$transaction(async (tx) => {
    const issue = await heldIssue(tx, issueId);
    if (!issue.startedAt) throw new Invalid("This transfusion was not started.");
    if (issue.finishedAt) throw new Invalid("This transfusion was already ended.");
    await tx.bloodIssue.update({ where: { id: issueId }, data: { finishedAt: new Date(), finishedById: actor.userId, givenMl, reaction, reactionDetails: details, version: { increment: 1 }, updatedById: actor.userId } });
    await putUnit(tx, actor, issue.unitId, { status: "TRANSFUSED" });
    await touched(tx, actor, reaction ? "blood.reaction" : "blood.finished", issue.request, { issueId });
    await lock(tx, `blood-request:${issue.requestId}`);
    const given = await tx.bloodIssue.count({ where: { requestId: issue.requestId, finishedAt: { not: null } } });
    if (given >= issue.request.units && !(await tx.bloodIssue.count({ where: { requestId: issue.requestId, ...OUT } }))) await close(tx, actor, issue.requestId, "DONE");
  });
}

async function close(tx: Tx, actor: Actor, id: string, status: "DONE" | "CANCELLED", closeReason: string | null = null) {
  await tx.bloodUnit.updateMany({ where: { requestId: id, status: "RESERVED" }, data: { status: "AVAILABLE", requestId: null, version: { increment: 1 }, updatedById: actor.userId } });
  await tx.bloodRequest.updateMany({ where: { id, status: "REQUESTED" }, data: { status, closeReason, version: { increment: 1 }, updatedById: actor.userId } });
}

/** No more blood is needed. The doctor or the laboratory closes it; bags kept for the patient are free again. */
export async function closeRequest(actor: Actor, id: string, reasonTyped: string) {
  const row = await requestInReach(actor, id);
  if (!row) throw new Invalid("No such request.");
  if (!keepsBlood(actor, row.branch)) {
    if (!permits(actor, "blood", "create")) { await auditDenied(actor, "blood", "create"); throw new AccessDenied(); }
    await writableEncounter(actor, row.encounterId, "approve");
  }
  const reason = text(reasonTyped, "Reason", 300);
  await getDb().$transaction(async (tx) => {
    const r = await heldRequest(tx, id);
    if (await tx.bloodIssue.count({ where: { requestId: id, ...OUT } })) throw new Invalid("A bag is still with the ward. Finish the transfusion or take the bag back first.");
    await close(tx, actor, id, await tx.bloodIssue.count({ where: { requestId: id, finishedAt: { not: null } } }) ? "DONE" : "CANCELLED", reason);
    await touched(tx, actor, "blood.request_closed", r);
  });
}

/** Open requests a branch's laboratory has not finished, for the bell. */
export const waitingRequests = (branchId: string) => getDb().bloodRequest.count({ where: { branchId, status: "REQUESTED" } });

/** For the slip that goes with a bag. */
export async function bloodSlip(actor: Actor, issueId: string) {
  if (!seesBlood(actor)) return null;
  const issue = isId(issueId) ? await getDb().bloodIssue.findUnique({ where: { id: issueId }, select: { requestId: true } }) : null;
  const request = issue && await getBloodRequest(actor, issue.requestId);
  const row = request?.bloodIssues.find((i) => i.id === issueId);
  if (!request || !row) return null;
  return { request, issue: row, matched: !needsMatch(row.unit.component) || request.crossmatches.some((c) => c.unitId === row.unitId && c.compatible && c.createdAt <= row.createdAt) };
}
