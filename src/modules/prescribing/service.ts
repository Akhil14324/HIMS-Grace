/**
 * Prescriptions, for a consultation or a stay on a ward. A draft's lines are rewritten while the
 * doctor works. Issuing freezes them: after that a line can be stopped, or the whole prescription
 * replaced by a new one. The pharmacy sees issued ones only and never changes them.
 */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { visitWhere } from "@/modules/access/policy";
import { auditDenied, authorize, permits, requireAtBranch, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { clinicalVisits, writableEncounter } from "@/modules/care/service";
import { allergyGroups, sharedGroup } from "./allergy-groups";
import { announce } from "@/modules/events/service";
import { knownAllergies } from "@/modules/patients/service";
import { mustBeMine } from "@/modules/queue/service";
import { settingOf } from "@/modules/settings/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";
import { nextNumber } from "@/server/db/number";

import {
  amount, doseText, emptyLine, FOOD_LABEL, genericParts, patternOf, quantityFor, readTiming, sameSubstance, timingText, unanswered,
  type MedicineLine, type Timing, type Warning,
} from "./policy";

type Tx = Prisma.TransactionClient;
const by = (actor: Actor) => ({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId });
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
const MAX_LINES = 40;

/** An out-patient encounter or an admission: exactly one. */
export interface PrescribingPlace {
  encounterId?: string;
  admissionId?: string;
  /** With an admission: what the patient takes home when it ends. */
  takeHome?: boolean;
}

/** A place the caller may prescribe in. Get it from `prescribingPlace`. */
export interface Prescribing {
  patientId: string;
  visitId: string;
  branchId: string;
  encounterId: string | null;
  admissionId: string | null;
}
/** Medicines to take home end what the ward gave, so they are not compared with this visit's own. */
interface TakeHome extends Prescribing { takeHome: true }

/** Only the doctor of the encounter, or on a ward a doctor who looks after the patient. */
export async function prescribingPlace(actor: Actor, place: PrescribingPlace): Promise<Prescribing | TakeHome> {
  if (!!place.encounterId === !!place.admissionId) throw new Invalid("Reload the page and try again.");
  if (place.encounterId) {
    const encounter = await writableEncounter(actor, place.encounterId, "approve");
    await requireAtBranch(actor, "order", "create", encounter.branchId, encounter.patientId);
    mustBeMine(actor, encounter);
    if (encounter.status === "PLANNED") throw new Invalid("Start the consultation first.");
    if (encounter.status === "CANCELLED") throw new Invalid("This encounter was cancelled.");
    return { patientId: encounter.patientId, visitId: encounter.visitId, branchId: encounter.branchId, encounterId: encounter.id, admissionId: null };
  }
  const stay = uuid(place.admissionId!)
    ? await getDb().admission.findUnique({ where: { id: place.admissionId }, select: { id: true, patientId: true, visitId: true, branchId: true, encounterId: true, dischargedAt: true } }) : null;
  if (!stay) throw new Invalid("No such admission.");
  await requireAtBranch(actor, "order", "create", stay.branchId, stay.patientId);
  if (place.takeHome) return { patientId: stay.patientId, visitId: stay.visitId, branchId: stay.branchId, encounterId: stay.encounterId, admissionId: null, takeHome: true } satisfies TakeHome;
  if (stay.dischargedAt) throw new Invalid("This patient has been discharged.");
  return { patientId: stay.patientId, visitId: stay.visitId, branchId: stay.branchId, encounterId: null, admissionId: stay.id };
}

// ───── Medicines and warnings ─────

/** Medicines by brand, generic name, strength or form. */
export async function searchMedicines(actor: Actor, query: string) {
  await authorize(actor, "order", "create");
  const words = query.trim().split(/\s+/).filter(Boolean).slice(0, 5);
  if (words.join("").length < 2) return [];
  const has = (w: string) => ({ contains: w, mode: "insensitive" as const });
  const rows = await getDb().item.findMany({
    where: { isMedicine: true, isActive: true, AND: words.map((w) => ({ OR: [{ name: has(w) }, { genericName: has(w) }, { strength: has(w) }, { form: has(w) }] })) },
    select: {
      id: true, name: true, genericName: true, strength: true, form: true, unit: true, defaultRoute: true, defaultDoseUnit: true, isHighRisk: true, isLookAlike: true,
      isRestricted: true, restrictedPrescribers: { where: { userId: actor.userId, isActive: true }, select: { id: true } },
    },
    orderBy: { name: "asc" }, take: 20,
  });
  return rows.map(({ restrictedPrescribers, ...r }) => ({ ...r, allowed: !r.isRestricted || restrictedPrescribers.length > 0 }));
}
export type MedicineHit = Awaited<ReturnType<typeof searchMedicines>>[number];

/** Routes and units the hospital uses, for the form. */
export async function medicineChoices(branchId: string) {
  const [routes, units] = await Promise.all([settingOf("clinical.routes", { branchId }), settingOf("clinical.doseUnits", { branchId })]);
  return { routes, units };
}

interface Checked extends Timing {
  itemId: string | null;
  medicineName: string;
  genericName: string | null;
  route: string;
  foodTiming: MedicineLine["food"];
  instructions: string | null;
  quantity: number | null;
  overrideReason: string | null;
  acknowledged: boolean;
  isHighRisk: boolean;
  /** Restricted to named doctors, and this is not one of them. */
  refused: boolean;
}

/** Reads what was typed. Names come from the item, so nothing else can be prescribed under its ID. */
async function readLines(db: Tx, actor: Actor, lines: MedicineLine[]): Promise<Checked[]> {
  if (lines.length > MAX_LINES) throw new Invalid(`Up to ${MAX_LINES} medicines on one prescription.`);
  const ids = lines.map((l) => l.itemId).filter(Boolean);
  if (!ids.every(uuid)) throw new Invalid("Choose the medicine again.");
  const items = new Map((ids.length ? await db.item.findMany({
    where: { id: { in: ids }, isMedicine: true, isActive: true }, include: { restrictedPrescribers: { where: { userId: actor.userId, isActive: true }, select: { id: true } } },
  }) : []).map((i) => [i.id, i]));
  return lines.map((line) => {
    if (line.copiedFrom) throw new Invalid(`${line.medicineName}: accept or remove this copied medicine.`);
    const item = line.itemId ? items.get(line.itemId) : null;
    if (line.itemId && !item) throw new Invalid(`${line.medicineName || "A medicine"} is no longer available. Choose another.`);
    const medicineName = item?.name ?? text(line.medicineName, "Medicine name", 120);
    const read = readTiming({ ...line, medicineName });
    if ("problem" in read) throw new Invalid(read.problem);
    const typed = line.quantity.trim() ? amount(line.quantity) : null;
    if (line.quantity.trim() && !typed) throw new Invalid(`${medicineName}: the quantity is not a number.`);
    return {
      ...read.timing, itemId: item?.id ?? null, medicineName, genericName: item ? item.genericName : line.genericName.trim().slice(0, 120) || null,
      route: line.route.trim().slice(0, 60), foodTiming: line.food in FOOD_LABEL ? line.food : "ANY", instructions: line.instructions.trim().slice(0, 200) || null,
      quantity: line.quantityTyped && typed ? typed : quantityFor(read.timing, item ?? undefined),
      overrideReason: line.overrideReason.trim().slice(0, 300) || null, acknowledged: line.acknowledged === true, isHighRisk: !!item?.isHighRisk,
      refused: !!item?.isRestricted && !item.restrictedPrescribers.length,
    };
  });
}

const lineRow = {
  id: true, medicineName: true, genericName: true, itemId: true, doseQuantity: true, doseUnit: true, morning: true, afternoon: true, evening: true, night: true,
  everyHours: true, whenNeeded: true, days: true, route: true, foodTiming: true, instructions: true, quantity: true, overrideReason: true,
  stoppedAt: true, stopReason: true, item: { select: { unit: true, strength: true } },
} satisfies Prisma.PrescriptionLineSelect;
type LineRow = Prisma.PrescriptionLineGetPayload<{ select: typeof lineRow }>;

const asTiming = (l: LineRow): Timing => {
  const n = (v: Prisma.Decimal | null) => (v === null ? null : Number(v));
  return {
    doseQuantity: Number(l.doseQuantity), doseUnit: l.doseUnit, morning: n(l.morning), afternoon: n(l.afternoon), evening: n(l.evening), night: n(l.night),
    everyHours: l.everyHours, whenNeeded: l.whenNeeded, days: l.days,
  };
};

/** How long a medicine without a number of days counts as being taken after a consultation. */
const OPEN_ENDED_DAYS = 30;

/**
 * Medicines the patient is taking now: issued, not stopped, and still within their days. On a ward an
 * open-ended one lasts until discharge. No permission check: `currentMedicines` has it.
 */
async function takingNow(db: Tx, patientId: string, where: Prisma.PrescriptionWhereInput = {}) {
  const now = Date.now();
  const rows = await db.prescriptionLine.findMany({
    where: { stoppedAt: null, prescription: { AND: [where, {
      status: "ISSUED", issuedAt: { gte: new Date(now - 366 * 86_400_000) }, patient: { OR: [{ id: patientId }, { mergedIntoId: patientId }] },
    }] } },
    select: { ...lineRow, prescription: { select: {
      id: true, number: true, issuedAt: true, visitId: true, admissionId: true, doctor: { select: { name: true } },
      visit: { select: { isConfidential: true } }, admission: { select: { dischargedAt: true } },
    } } },
    orderBy: [{ prescription: { issuedAt: "desc" } }, { rank: "asc" }], take: 200,
  });
  return rows.filter(({ days, prescription: p }) => {
    if (p.admission && p.admission.dischargedAt) return false;
    if (p.admission && !days) return true;
    return p.issuedAt!.getTime() + (days ?? OPEN_ENDED_DAYS) * 86_400_000 > now;
  });
}

export async function currentMedicines(actor: Actor, patientId: string) {
  const visit = await clinicalVisits(actor);
  if (!uuid(patientId)) return [];
  return (await takingNow(getDb(), patientId, { visit })).map((l) => ({ ...asView(l), prescriptionId: l.prescription.id, issuedAt: l.prescription.issuedAt!, doctor: l.prescription.doctor.name }));
}

/** Compares the rows with the patient's allergies, with each other and with what is already being taken. */
async function warningsFor(db: Tx, where: Prescribing, lines: Checked[], replacing?: string): Promise<Warning[]> {
  const warnings: Warning[] = [];
  const names = lines.map((l) => (l.genericName ? genericParts(l.genericName) : [l.medicineName.toLowerCase()]));
  lines.forEach((l, line) => {
    if (l.refused) warnings.push({ line, kind: "RESTRICTED", weight: "BLOCK", text: `${l.medicineName} may be prescribed by named doctors only, and you are not one of them.` });
    if (l.isHighRisk) warnings.push({ line, kind: "HIGH_RISK", weight: "CHECK", text: `${l.medicineName} is a high-risk medicine. Check the dose again.` });
  });
  // Whether a hospital wants these is a setting; the two above are not warnings but rules.
  if (!lines.length || !(await settingOf("clinical.medicineWarnings", { branchId: where.branchId }, db))) return warnings;

  const groups = allergyGroups(await settingOf("clinical.allergyGroups", { branchId: where.branchId }, db));
  for (const allergy of await knownAllergies(where.patientId, db)) {
    lines.forEach((l, line) => {
      const match = [...names[line], l.medicineName].some((n) => sameSubstance(allergy.genericName ?? allergy.substance, n) || sameSubstance(allergy.substance, n));
      const family = match ? null : sharedGroup([allergy.genericName, allergy.substance], [...names[line], l.medicineName], groups);
      if (match || family) warnings.push({ line, kind: "ALLERGY", weight: "REASON", text: `Recorded allergy: ${allergy.substance}${allergy.reaction ? ` (${allergy.reaction})` : ""}.${family ? ` ${l.medicineName} is of the same family (${family}).` : ""}` });
    });
  }

  const taking = (await takingNow(db, where.patientId)).filter((t) => t.prescription.id !== replacing && !("takeHome" in where && t.prescription.visitId === where.visitId));
  // Another department's confidential visit is not named, but its medicine still counts.
  const others = taking.map((t) => ({
    parts: t.genericName ? genericParts(t.genericName) : [t.medicineName.toLowerCase()], itemId: t.itemId,
    name: t.prescription.visit.isConfidential && t.prescription.visitId !== where.visitId ? "a medicine from a confidential visit" : `${t.medicineName} (prescribed ${t.prescription.number})`,
  }));
  const pairs: { line: number; a: string[]; b: string[]; with: string; same: boolean }[] = [];
  lines.forEach((l, line) => {
    lines.slice(0, line).forEach((o, i) => pairs.push({ line, a: names[line], b: names[i], with: `${o.medicineName} on this prescription`, same: !!l.itemId && l.itemId === o.itemId }));
    others.forEach((o) => pairs.push({ line, a: names[line], b: o.parts, with: o.name, same: !!l.itemId && l.itemId === o.itemId }));
  });
  for (const p of pairs) {
    if (p.same || p.a.some((n) => p.b.includes(n))) warnings.push({ line: p.line, kind: "DUPLICATE", weight: "REASON", text: `Same medicine as ${p.with}.` });
  }
  const all = [...new Set(pairs.flatMap((p) => [...p.a, ...p.b]))];
  const known = all.length > 1 ? await db.medicineInteraction.findMany({ where: { isActive: true, genericA: { in: all }, genericB: { in: all } } }) : [];
  for (const p of pairs) {
    for (const k of known) {
      if (!((p.a.includes(k.genericA) && p.b.includes(k.genericB)) || (p.a.includes(k.genericB) && p.b.includes(k.genericA)))) continue;
      warnings.push({
        line: p.line, kind: "INTERACTION", weight: k.level === "CONTRAINDICATED" ? "BLOCK" : k.level === "MAJOR" ? "REASON" : "NOTE",
        text: `${k.level === "CONTRAINDICATED" ? "Must not be given with" : "Interacts with"} ${p.with}: ${k.note}`,
      });
    }
  }
  return warnings;
}

/** For the form, while the doctor is still writing. Rows that are not finished yet are passed over. */
export async function checkMedicines(actor: Actor, place: PrescribingPlace, lines: MedicineLine[], replacing?: string): Promise<Warning[]> {
  const where = await prescribingPlace(actor, place);
  const at: number[] = [];
  const ready = lines.flatMap((l, i) => {
    if (!l.itemId && !l.medicineName.trim()) return [];
    at.push(i);
    // Only the names matter here, so an unfinished timing must not hide a warning.
    return [emptyLine({ itemId: l.itemId, medicineName: l.medicineName, genericName: l.genericName, doseUnit: "-", route: "-" })];
  });
  return (await warningsFor(getDb(), where, await readLines(getDb(), actor, ready), replacing)).map((w) => ({ ...w, line: at[w.line] }));
}

// ───── Writing ─────

export interface DraftInput {
  lines: MedicineLine[];
  /** The version the doctor had open; 0 when there was no draft. */
  version: number;
}

const OUT_OF_DATE = "These medicines were saved in another window. Reload to see them.";

const draftWhere = (actor: Actor, where: Prescribing): Prisma.PrescriptionWhereInput => ({
  status: "DRAFT", ...(where.encounterId ? { encounterId: where.encounterId } : { admissionId: where.admissionId, doctorId: actor.userId }),
});

const audit = (tx: Tx, actor: Actor, where: Pick<Prescribing, "patientId" | "branchId">, id: string, what: string) => recordAudit({
  ...by(actor), action: `prescription.${what}`, outcome: "SUCCESS", entityType: "prescription", entityId: id, patientId: where.patientId, branchId: where.branchId,
}, tx);

function lineData(l: Checked, rank: number) {
  return {
    rank, itemId: l.itemId, medicineName: l.medicineName, genericName: l.genericName, doseQuantity: l.doseQuantity, doseUnit: l.doseUnit, morning: l.morning,
    afternoon: l.afternoon, evening: l.evening, night: l.night, everyHours: l.everyHours, whenNeeded: l.whenNeeded, days: l.days, route: l.route,
    foodTiming: l.foodTiming, instructions: l.instructions, quantity: l.quantity,
    overrideReason: [l.overrideReason, l.isHighRisk && l.acknowledged ? CHECKED_DOSE : null].filter(Boolean).join(" ") || null,
  };
}
/** Kept with the reason, because the table has one column for both. */
const CHECKED_DOSE = "High-risk medicine: dose checked by the doctor.";

/** In the caller's transaction, for a screen that saves a note at the same time. */
export async function savePrescriptionDraftIn(tx: Tx, actor: Actor, where: Prescribing, input: DraftInput): Promise<{ id: string; version: number } | null> {
  await lock(tx, `prescription:${where.encounterId ?? where.admissionId}`);
  const draft = await tx.prescription.findFirst({ where: draftWhere(actor, where), select: { id: true, version: true } });
  if ((draft?.version ?? 0) !== input.version) throw new Invalid(OUT_OF_DATE);
  if (!draft && !input.lines.length) return null;
  const lines = await readLines(tx, actor, input.lines);
  if (!draft) {
    const made = await tx.prescription.create({
      data: {
        number: await nextNumber(tx, where.branchId, "RX"), ...where, doctorId: actor.userId, createdById: actor.userId,
        prescriptionLines: { create: lines.map(lineData) },
      },
      select: { id: true, version: true },
    });
    await audit(tx, actor, where, made.id, "draft_saved");
    return made;
  }
  await tx.prescriptionLine.deleteMany({ where: { prescriptionId: draft.id } });
  await tx.prescriptionLine.createMany({ data: lines.map((l, i) => ({ prescriptionId: draft.id, ...lineData(l, i) })) });
  await audit(tx, actor, where, draft.id, "draft_saved");
  // A doctor who took the encounter over goes on with its draft.
  return tx.prescription.update({ where: { id: draft.id }, data: { doctorId: actor.userId, updatedById: actor.userId, version: { increment: 1 } }, select: { id: true, version: true } });
}

export async function savePrescriptionDraft(actor: Actor, place: PrescribingPlace, input: DraftInput) {
  const where = await prescribingPlace(actor, place);
  return getDb().$transaction((tx) => savePrescriptionDraftIn(tx, actor, where, input));
}

/** Refuses until every warning has been answered. Uses what was just typed, or the saved draft. */
async function mustBeSafe(tx: Tx, actor: Actor, where: Prescribing, lines: MedicineLine[], replacing?: string) {
  if (!lines.length) throw new Invalid("Add at least one medicine.");
  const open = unanswered(lines, await warningsFor(tx, where, await readLines(tx, actor, lines), replacing));
  if (open.length) {
    // What cannot be prescribed at all comes first: answering the rest would be wasted.
    const w = open.find((o) => o.weight === "BLOCK") ?? open[0];
    throw new Invalid(`${lines[w.line].medicineName}: ${w.text} ${w.weight === "BLOCK" ? "It cannot be prescribed." : w.weight === "CHECK" ? "Tick that you have checked it." : "Write why you are going on, or remove it."}`);
  }
}

/** Issues the draft of this place, if it has medicines. An empty draft is put aside. */
export async function issueDraftIn(tx: Tx, actor: Actor, where: Prescribing): Promise<{ id: string; number: string } | null> {
  await lock(tx, `prescription:${where.encounterId ?? where.admissionId}`);
  const draft = await tx.prescription.findFirst({
    where: draftWhere(actor, where), select: { id: true, number: true, prescriptionLines: { select: lineRow, orderBy: { rank: "asc" } } },
  });
  if (!draft) return null;
  const change = { version: { increment: 1 }, updatedById: actor.userId } as const;
  if (!draft.prescriptionLines.length) {
    await tx.prescription.update({ where: { id: draft.id }, data: { status: "CANCELLED", reason: "No medicines", ...change } });
    return null;
  }
  await mustBeSafe(tx, actor, where, draft.prescriptionLines.map(asLine));
  await tx.prescription.update({ where: { id: draft.id }, data: { status: "ISSUED", issuedAt: new Date(), doctorId: actor.userId, ...change } });
  await audit(tx, actor, where, draft.id, "issued");
  await announce(tx, "pharmacy", where.branchId, draft.id);
  return { id: draft.id, number: draft.number };
}

/** Saves what is on the screen and issues it, in one step. */
export async function issuePrescription(actor: Actor, place: PrescribingPlace, input: DraftInput) {
  const where = await prescribingPlace(actor, place);
  return getDb().$transaction(async (tx) => {
    await savePrescriptionDraftIn(tx, actor, where, input);
    const issued = await issueDraftIn(tx, actor, where);
    if (!issued) throw new Invalid("Add at least one medicine.");
    return issued;
  });
}

/** A new prescription in place of an issued one, which stays readable. */
export async function replacePrescription(actor: Actor, id: string, input: { lines: MedicineLine[]; reason: string }) {
  const old = uuid(id) ? await getDb().prescription.findUnique({ where: { id }, select: { id: true, encounterId: true, admissionId: true } }) : null;
  if (!old) throw new Invalid("No such prescription.");
  const where = await prescribingPlace(actor, old.admissionId ? { admissionId: old.admissionId } : { encounterId: old.encounterId ?? undefined });
  const reason = text(input.reason, "Reason for the change", 300);
  return getDb().$transaction(async (tx) => {
    await lock(tx, `prescription:${where.encounterId ?? where.admissionId}`);
    const { count } = await tx.prescription.updateMany({ where: { id, status: "ISSUED" }, data: { status: "REPLACED", version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid("This prescription has already been replaced. Reload to see the new one.");
    await mustBeSafe(tx, actor, where, input.lines, id);
    const lines = await readLines(tx, actor, input.lines);
    const made = await tx.prescription.create({
      data: {
        number: await nextNumber(tx, where.branchId, "RX"), ...where, doctorId: actor.userId, createdById: actor.userId, replacesId: id, reason,
        prescriptionLines: { create: lines.map(lineData) },
      },
      select: { id: true, number: true },
    });
    // The lines are frozen from here on.
    await tx.prescription.update({ where: { id: made.id }, data: { status: "ISSUED", issuedAt: new Date() } });
    await audit(tx, actor, where, id, "replaced");
    await audit(tx, actor, where, made.id, "issued");
    await announce(tx, "pharmacy", where.branchId, made.id);
    if (where.admissionId) await announce(tx, "ward", where.branchId, made.id);
    return made;
  });
}

/**
 * Issues what the patient takes home, in the transaction that signs the discharge summary, or
 * replaces it when the summary is corrected. It belongs to the visit and not to the admission, so it
 * never appears on the ward's medicine chart. The same medicines again change nothing.
 */
export async function issueTakeHome(tx: Tx, actor: Actor, admissionId: string, lines: MedicineLine[], reason?: string) {
  const place = await prescribingPlace(actor, { admissionId, takeHome: true });
  const where = { patientId: place.patientId, visitId: place.visitId, branchId: place.branchId, encounterId: place.encounterId, admissionId: null };
  await lock(tx, `prescription:take-home:${admissionId}`);
  const old = await tx.prescription.findFirst({
    where: { visitId: where.visitId, admissionId: null, status: "ISSUED" }, orderBy: { issuedAt: "desc" }, select: { id: true, number: true, prescriptionLines: { select: lineRow, orderBy: { rank: "asc" } } },
  });
  const wanted = (await readLines(tx, actor, lines)).map(lineData);
  const same = (l: (typeof wanted)[number], o: LineRow) => Object.entries(l).every(([k, v]) => k === "rank" || String(v ?? "") === String(o[k as keyof LineRow] ?? ""));
  if (old && old.prescriptionLines.length === wanted.length && wanted.every((l, i) => same(l, old.prescriptionLines[i]))) return { id: old.id, number: old.number };
  if (lines.length) await mustBeSafe(tx, actor, place, lines);
  if (old) {
    await tx.prescription.update({ where: { id: old.id }, data: { status: "REPLACED", version: { increment: 1 }, updatedById: actor.userId } });
    await audit(tx, actor, where, old.id, "replaced");
  }
  if (!lines.length) return null;
  const made = await tx.prescription.create({
    data: {
      number: await nextNumber(tx, where.branchId, "RX"), ...where, doctorId: actor.userId, createdById: actor.userId, replacesId: old?.id, reason: old ? reason : null, prescriptionLines: { create: wanted },
    },
    select: { id: true, number: true },
  });
  await tx.prescription.update({ where: { id: made.id }, data: { status: "ISSUED", issuedAt: new Date() } });
  await audit(tx, actor, where, made.id, "issued");
  await announce(tx, "pharmacy", where.branchId, made.id);
  return made;
}

/** Stops one medicine of an issued prescription. Any doctor looking after the patient may. */
export async function stopLine(actor: Actor, lineId: string, reason: string) {
  const line = uuid(lineId) ? await getDb().prescriptionLine.findUnique({
    where: { id: lineId }, select: { id: true, prescription: { select: { id: true, branchId: true, patientId: true, status: true, admissionId: true } } },
  }) : null;
  if (!line) {
    await auditDenied(actor, "order", "update");
    throw new Invalid("No such medicine.");
  }
  const { prescription } = line;
  await requireAtBranch(actor, "order", "update", prescription.branchId, prescription.patientId);
  if (prescription.status !== "ISSUED") throw new Invalid("Only an issued medicine can be stopped.");
  const why = text(reason, "A reason", 300);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.prescriptionLine.updateMany({ where: { id: lineId, stoppedAt: null }, data: { stoppedAt: new Date(), stoppedById: actor.userId, stopReason: why } });
    if (!count) throw new Invalid("This medicine is already stopped.");
    await audit(tx, actor, prescription, prescription.id, "line_stopped");
    await announce(tx, "pharmacy", prescription.branchId, prescription.id);
    if (prescription.admissionId) await announce(tx, "ward", prescription.branchId, prescription.id);
  });
}

// ───── Reading ─────

/** A saved line as a form row, for a draft, a replacement or a copy. */
function asLine(l: LineRow): MedicineLine {
  const t = asTiming(l);
  const s = (n: number | null) => (n === null ? "" : String(n));
  const worked = quantityFor(t, l.item ?? undefined);
  return {
    itemId: l.itemId ?? "", medicineName: l.medicineName, genericName: l.genericName ?? "", dose: s(t.doseQuantity), doseUnit: t.doseUnit, route: l.route,
    pattern: patternOf(t), morning: s(t.morning), afternoon: s(t.afternoon), evening: s(t.evening), night: s(t.night), everyHours: s(t.everyHours), days: s(t.days),
    food: l.foodTiming, instructions: l.instructions ?? "", quantity: l.quantity === null ? "" : String(Number(l.quantity)),
    quantityTyped: l.quantity !== null && Number(l.quantity) !== worked, overrideReason: (l.overrideReason ?? "").replace(CHECKED_DOSE, "").trim(),
    acknowledged: !!l.overrideReason?.endsWith(CHECKED_DOSE), stockUnit: l.item?.unit, strength: l.item?.strength ?? undefined,
  };
}

/** A saved line in words. */
function asView(l: LineRow) {
  const t = asTiming(l);
  return {
    id: l.id, itemId: l.itemId, medicineName: l.medicineName, genericName: l.genericName, dose: doseText(t), timing: timingText(t), days: l.days, route: l.route,
    food: l.foodTiming === "ANY" ? null : FOOD_LABEL[l.foodTiming], instructions: l.instructions, quantity: l.quantity === null ? null : String(Number(l.quantity)),
    unit: l.item?.unit ?? null, overrideReason: l.overrideReason, stoppedAt: l.stoppedAt, stopReason: l.stopReason, form: asLine(l),
  };
}
export type LineView = ReturnType<typeof asView>;

export interface PrescriptionsQuestion {
  id?: string;
  patientId?: string;
  visitId?: string;
  encounterId?: string;
  admissionId?: string;
  /** Leaves out replaced and cancelled ones. */
  current?: boolean;
  take?: number;
}

/**
 * Prescriptions, newest first. People who look after the patient also see drafts; the pharmacy and
 * billing see what was issued.
 */
export async function prescriptionsOf(actor: Actor, q: PrescriptionsQuestion) {
  const clinical = permits(actor, "clinical-history", "read") && permits(actor, "encounter", "read");
  const visit = clinical ? await clinicalVisits(actor) : visitWhere(await authorize(actor, "dispensing", "read"));
  const { id, patientId, visitId, encounterId, admissionId } = q;
  const ids = [id, patientId, visitId, encounterId, admissionId].filter((v): v is string => !!v);
  if (!ids.length || !ids.every(uuid)) return [];
  return found({ AND: [
    { visit },
    patientId ? { patient: { OR: [{ id: patientId }, { mergedIntoId: patientId }] } } : {},
    { id, visitId, encounterId, admissionId },
    clinical ? {} : { status: { not: "DRAFT" } },
    q.current ? { status: { in: ["DRAFT", "ISSUED"] } } : {},
  ] }, q.take);
}

async function found(where: Prisma.PrescriptionWhereInput, take = 50) {
  const rows = await getDb().prescription.findMany({
    where,
    select: {
      id: true, number: true, status: true, issuedAt: true, createdAt: true, version: true, reason: true, patientId: true, visitId: true, encounterId: true, admissionId: true,
      branchId: true, doctorId: true, doctor: { select: { name: true } }, replaces: { select: { number: true } }, branch: { select: { timezone: true } },
      encounter: { select: { department: { select: { name: true } } } }, prescriptionLines: { select: lineRow, orderBy: { rank: "asc" } },
    },
    orderBy: { createdAt: "desc" }, take: Math.min(take, 200),
  });
  return rows.map(({ prescriptionLines, ...r }) => ({ ...r, lines: prescriptionLines.map(asView) }));
}
export type PrescriptionView = Awaited<ReturnType<typeof prescriptionsOf>>[number];

/** Issued prescriptions of an encounter, for a note or paper the caller has already been allowed to open. */
export const issuedIn = (encounterId: string) => found({ encounterId, status: "ISSUED" });
