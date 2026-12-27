/** The medicine chart: which doses are due, recording them, and the ward's dealings with the pharmacy. */
import "server-only";

import type { DoseStatus, Prisma } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { grantsFor } from "@/modules/access/policy";
import { requireAtBranch, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { sum } from "@/modules/billing/money";
import { announce } from "@/modules/events/service";
import { closeMedicineRequest, consumeItems, pharmaciesOf, receiveMedicines, requestMedicines, returnFromWard } from "@/modules/pharmacy/service";
import { settingOf } from "@/modules/settings/service";
import { getDb } from "@/server/db/client";
import { lock, refusedBy } from "@/server/db/lock";

import { CHART_HOURS, cleanId, DOSE_LABEL, DOSE_MARGIN_MINUTES, doseState, dosesDue, doseText, LATEST_GIVE_HOURS, timingText, type Timing } from "./policy";
import { alsoCares, auditOf, clinicalAdmission, uuid, wardAdmission, type AdmissionRow, type Tx } from "./reach";

const HOUR = 3_600_000;
const MINUTE = 60_000;

const lineRow = {
  id: true, itemId: true, medicineName: true, genericName: true, doseQuantity: true, doseUnit: true, morning: true, afternoon: true, evening: true, night: true, everyHours: true, whenNeeded: true, days: true,
  route: true, instructions: true, stoppedAt: true, stopReason: true, item: { select: { isHighRisk: true, unit: true } },
  prescription: { select: {
    admissionId: true, status: true, issuedAt: true, number: true, doctor: { select: { name: true } }, admission: { select: { dischargedAt: true } },
    prescriptions: { where: { issuedAt: { not: null } }, select: { issuedAt: true }, orderBy: { issuedAt: "asc" as const }, take: 1 },
  } },
} satisfies Prisma.PrescriptionLineSelect;
type Line = Prisma.PrescriptionLineGetPayload<{ select: typeof lineRow }>;

/** When a line stops: it was stopped, its prescription was replaced, or the patient left. */
function timingOf(l: Line): Timing {
  const n = (v: Prisma.Decimal | null) => (v === null ? null : Number(v));
  const ends = [l.stoppedAt, l.prescription.prescriptions[0]?.issuedAt, l.prescription.admission?.dischargedAt].filter((d): d is Date => !!d).map((d) => d.getTime());
  return {
    doseQuantity: Number(l.doseQuantity), doseUnit: l.doseUnit, morning: n(l.morning), afternoon: n(l.afternoon), evening: n(l.evening), night: n(l.night), everyHours: l.everyHours,
    whenNeeded: l.whenNeeded, days: l.days, issuedAt: l.prescription.issuedAt!, endsAt: ends.length ? new Date(Math.min(...ends)) : null,
  };
}
/** Only an in-patient prescription is on the chart; what the patient takes home has no admission. */
const chartLines = (admissionIds: string[], db: Tx = getDb()) => db.prescriptionLine.findMany({
  where: { prescription: { admissionId: { in: admissionIds }, status: { in: ["ISSUED", "REPLACED"] }, issuedAt: { not: null } } }, select: lineRow, orderBy: [{ prescription: { issuedAt: "asc" } }, { rank: "asc" }],
});
const running = (l: Line, now: Date) => {
  const t = timingOf(l);
  return (!t.endsAt || t.endsAt > now) && (!t.days || t.issuedAt.getTime() + t.days * 24 * HOUR > now.getTime());
};

/** For the ward list: doses due now and overdue, for each admission. */
export async function doseCounts(admissionIds: string[], timeZone: string, now: Date) {
  const from = new Date(now.getTime() - CHART_HOURS * HOUR);
  const to = new Date(now.getTime() + DOSE_MARGIN_MINUTES * MINUTE);
  const [lines, done] = await Promise.all([
    chartLines(admissionIds), getDb().medicineAdministration.findMany({ where: { admissionId: { in: admissionIds }, dueAt: { gte: from } }, select: { prescriptionLineId: true, dueAt: true } }),
  ]);
  const recorded = new Set(done.map((d) => `${d.prescriptionLineId}:${d.dueAt.getTime()}`));
  const counts = new Map<string, { due: number; overdue: number }>();
  for (const l of lines) for (const d of dosesDue(timingOf(l), from, to, timeZone)) {
    if (recorded.has(`${l.id}:${d.dueAt.getTime()}`)) continue;
    const c = counts.get(l.prescription.admissionId!) ?? { due: 0, overdue: 0 };
    c[doseState(d.dueAt, now) === "OVERDUE" ? "overdue" : "due"] += 1;
    counts.set(l.prescription.admissionId!, c);
  }
  return counts;
}

/** Nurses and doctors of the departments caring for the patient, for the second check. */
async function checkers(a: AdmissionRow, userId: string) {
  const encounters = await getDb().encounter.findMany({ where: { visitId: a.visitId, status: "IN_PROGRESS" }, select: { departmentId: true } });
  const now = new Date();
  return getDb().user.findMany({
    where: { id: { not: userId }, status: "ACTIVE", userRoles: { some: {
      revokedAt: null, pendingApproval: false, validFrom: { lte: now }, OR: [{ validTo: null }, { validTo: { gt: now } }], role: { code: { in: ["NURSE", "DOCTOR"] } }, departmentId: { in: encounters.map((e) => e.departmentId) },
    } } }, select: { id: true, name: true }, orderBy: { name: "asc" },
  });
}

export async function medicineChart(actor: Actor, admissionId: string) {
  const a = await clinicalAdmission(actor, admissionId);
  const now = new Date();
  const [lines, records, secondCheck] = await Promise.all([
    chartLines([a.id]),
    getDb().medicineAdministration.findMany({ where: { admissionId: a.id }, orderBy: { recordedAt: "desc" }, take: 200, include: { givenBy: { select: { name: true } } } }),
    settingOf("pharmacy.highRiskSecondCheck", a.branch),
  ]);
  const open = a.status === "ADMITTED";
  const recorded = new Set(records.map((r) => `${r.prescriptionLineId}:${r.dueAt.getTime()}`));
  const view = (l: Line) => ({ lineId: l.id, medicine: l.medicineName, generic: l.genericName, route: l.route, instructions: l.instructions, highRisk: !!l.item?.isHighRisk });
  const doses = open ? lines.flatMap((l) => dosesDue(timingOf(l), new Date(now.getTime() - CHART_HOURS * HOUR), new Date(now.getTime() + 12 * HOUR), a.branch.timezone)
    .filter((d) => !recorded.has(`${l.id}:${d.dueAt.getTime()}`))
    .map((d) => ({
      ...view(l), dueAt: d.dueAt, dose: doseText(d.amount, l.doseUnit), state: doseState(d.dueAt, now),
      // A medicine stopped since, or a dose a day late, can only be recorded as not given.
      mayGive: running(l, now) && now.getTime() - d.dueAt.getTime() <= LATEST_GIVE_HOURS * HOUR,
    }))).sort((x, y) => x.dueAt.getTime() - y.dueAt.getTime()) : [];
  const names = new Map((await getDb().user.findMany({ where: { id: { in: records.flatMap((r) => r.checkedById ?? []) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const lineOf = new Map(lines.map((l) => [l.id, l]));
  return {
    open, timezone: a.branch.timezone, secondCheck,
    checkers: secondCheck && lines.some((l) => l.item?.isHighRisk) ? await checkers(a, actor.userId) : [],
    now: doses.filter((d) => d.state !== "LATER"), later: doses.filter((d) => d.state === "LATER"),
    current: lines.filter((l) => running(l, now)).map((l) => {
      const last = records.find((r) => r.prescriptionLineId === l.id && r.status === "GIVEN");
      return { ...view(l), itemId: l.itemId, unit: l.item?.unit ?? l.doseUnit, timing: timingText(timingOf(l)), dose: doseText(Number(l.doseQuantity), l.doseUnit), whenNeeded: l.whenNeeded, doctor: l.prescription.doctor.name, lastGiven: last?.dueAt ?? null };
    }),
    ended: lines.filter((l) => !running(l, now)).map((l) => ({ ...view(l), timing: timingText(timingOf(l)), reason: l.stopReason ?? (l.prescription.status === "REPLACED" ? "Replaced by a new prescription" : "Finished") })),
    records: records.slice(0, 60).map((r) => ({
      id: r.id, medicine: lineOf.get(r.prescriptionLineId)?.medicineName ?? "", dose: r.dose, route: r.route, dueAt: r.dueAt, recordedAt: r.recordedAt, status: r.status, reason: r.reason, by: r.givenBy.name, checkedBy: names.get(r.checkedById ?? "") ?? null,
    })),
  };
}

export interface NewDose {
  lineId: string;
  /** Empty for a medicine given when needed. */
  dueAt: string;
  status: string;
  /** Typed or scanned from the wristband, for giving. */
  patientId: string;
  reason: string;
  checkedById: string;
}

/** Records one dose as given, held or refused. The database keeps one record for each dose. */
export async function recordDose(actor: Actor, input: NewDose) {
  const found = uuid(input.lineId) ? await getDb().prescriptionLine.findUnique({ where: { id: input.lineId }, select: { prescription: { select: { admissionId: true } } } }) : null;
  if (!found?.prescription.admissionId) throw new Invalid("No such medicine.");
  const a = await wardAdmission(actor, found.prescription.admissionId);
  if (!Object.hasOwn(DOSE_LABEL, input.status)) throw new Invalid("Choose given, held or refused.");
  const status = input.status as DoseStatus;
  const reason = status === "GIVEN" ? input.reason.trim().slice(0, 300) || null : text(input.reason, "A reason", 300);
  if (status === "GIVEN") {
    const { uhid, mergedInto } = await getDb().patient.findUniqueOrThrow({ where: { id: a.patientId }, select: { uhid: true, mergedInto: { select: { uhid: true } } } });
    const typed = cleanId(input.patientId);
    if (!typed) throw new Invalid("Scan or type the Patient ID on the wristband before giving a medicine.");
    if (![uhid, mergedInto?.uhid].includes(typed)) {
      await recordAudit({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, action: "dose.wrong_patient", outcome: "FAILED", entityType: "prescription_line", entityId: input.lineId, patientId: a.patientId, branchId: a.branchId });
      throw new Invalid("STOP: that Patient ID is not this patient's. Nothing was recorded. Check the wristband.");
    }
  }
  const second = status === "GIVEN" && await settingOf("pharmacy.highRiskSecondCheck", a.branch);
  const checkedById = input.checkedById || null;
  // Reads another person's roles, so it is done before the lock is taken.
  const checkerCares = second && checkedById && uuid(checkedById) && checkedById !== actor.userId ? await alsoCares(checkedById, a.id) : false;

  return getDb().$transaction(async (tx) => {
    await lock(tx, `dose:${input.lineId}`);
    // Read again under the lock: the doctor may have stopped it meanwhile, or the patient left.
    const line = await tx.prescriptionLine.findUniqueOrThrow({ where: { id: input.lineId }, select: lineRow });
    if (line.prescription.admission?.dischargedAt) throw new Invalid("This patient has been discharged.");
    const now = new Date();
    const timing = timingOf(line);
    const isRunning = running(line, now);
    let dueAt = now;
    let amount = Number(line.doseQuantity);
    if (line.whenNeeded) {
      if (!isRunning) throw new Invalid("This medicine was stopped. Reload the chart.");
      const last = await tx.medicineAdministration.findFirst({ where: { prescriptionLineId: line.id, status: "GIVEN" }, orderBy: { dueAt: "desc" } });
      const wait = Math.max(5 * MINUTE, status === "GIVEN" ? (line.everyHours ?? 0) * HOUR : 0);
      if (last && now.getTime() - last.dueAt.getTime() < wait) {
        throw new Invalid(line.everyHours ? `The last dose was less than ${line.everyHours} hours ago.` : "A dose was recorded a moment ago. Reload the chart.");
      }
    } else {
      dueAt = new Date(input.dueAt);
      const dose = Number.isNaN(dueAt.getTime()) ? undefined : dosesDue(timing, dueAt, dueAt, a.branch.timezone)[0];
      if (!dose) throw new Invalid(isRunning ? "That dose is not on the chart. Reload it." : "This medicine was stopped. Reload the chart.");
      amount = dose.amount;
      const minutes = (dueAt.getTime() - now.getTime()) / MINUTE;
      if (minutes > DOSE_MARGIN_MINUTES) throw new Invalid(`Too early: a dose may be recorded from ${DOSE_MARGIN_MINUTES} minutes before it is due.`);
      if (status === "GIVEN" && !isRunning) throw new Invalid("This medicine was stopped and must not be given. Record the dose as held.");
      if (status === "GIVEN" && -minutes > LATEST_GIVE_HOURS * 60) throw new Invalid("This dose is more than a day late. Record it as held, and ask the doctor.");
      const already = await tx.medicineAdministration.findUnique({ where: { prescriptionLineId_dueAt: { prescriptionLineId: line.id, dueAt } }, include: { givenBy: { select: { name: true } } } });
      if (already) throw new Invalid(`This dose is already recorded as ${DOSE_LABEL[already.status].toLowerCase()} by ${already.givenBy.name}.`);
    }
    const needsSecond = second && !!line.item?.isHighRisk;
    if (needsSecond && !checkedById) throw new Invalid(`${line.medicineName} is a high-risk medicine. Choose the second nurse who checked it.`);
    if (needsSecond && checkedById === actor.userId) throw new Invalid("The second check has to be by somebody else.");
    if (needsSecond && !checkerCares) throw new Invalid("The second check has to be by a nurse or doctor who looks after this patient.");
    const row = await tx.medicineAdministration.create({ data: {
      prescriptionLineId: line.id, patientId: a.patientId, admissionId: a.id, dueAt, status, dose: doseText(amount, line.doseUnit), route: line.route, reason, givenById: actor.userId, checkedById: needsSecond ? checkedById : null,
    } }).catch((error) => { throw refusedBy(error, "medicine_administration") ? new Invalid("This dose is already recorded.") : error; });
    await auditOf(tx, actor, `dose.${status.toLowerCase()}`, "medicine_administration", row.id, a);
    await announce(tx, "ward", a.branchId, a.id);
    return row;
  });
}

// ───── The pharmacy ─────

/** Issued to the ward for this stay, with what can still go back. */
export async function wardStock(accountId: string, db: Tx = getDb()) {
  const sales = await db.pharmacySale.findMany({
    where: { accountId, medicineRequestId: { not: null } }, orderBy: { createdAt: "desc" }, take: 60,
    select: { id: true, number: true, createdAt: true, pharmacySaleLines: { select: { id: true, quantity: true, item: { select: { name: true, strength: true, unit: true } }, saleReturnLines: { select: { quantity: true } } } } },
  });
  return sales.map((s) => ({ ...s, pharmacySaleLines: undefined, lines: s.pharmacySaleLines.map((l) => ({
    id: l.id, name: [l.item.name, l.item.strength].filter(Boolean).join(" "), unit: l.item.unit, quantity: l.quantity, left: l.quantity.minus(sum(l.saleReturnLines.map((r) => r.quantity))),
  })) }));
}

export async function wardSupplies(actor: Actor, admissionId: string) {
  const a = await clinicalAdmission(actor, admissionId);
  const own = grantsFor(actor.grants, "stock", "read").flatMap((g) => (g.departmentId ? [g.departmentId] : []));
  const [requests, issued, pharmacies, stores, used] = await Promise.all([
    getDb().medicineRequest.findMany({
      where: { admissionId: a.id }, orderBy: { createdAt: "desc" }, take: 20,
      include: { store: { select: { name: true } }, medicineRequestLines: { include: { item: { select: { name: true, strength: true, unit: true } } } } },
    }),
    wardStock(a.accountId), pharmaciesOf(actor, a.branchId),
    getDb().store.findMany({
      where: { branchId: a.branchId, kind: "DEPARTMENT", isActive: true, departmentId: { in: own } }, orderBy: { name: "asc" },
      select: { id: true, name: true, stockBalances: { where: { quantity: { gt: 0 } }, select: { quantity: true, batch: { select: { item: { select: { id: true, name: true, strength: true, unit: true } } } } } } },
    }),
    getDb().pharmacySale.findMany({ where: { accountId: a.accountId, isConsumption: true }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, createdAt: true, pharmacySaleLines: { select: { quantity: true, item: { select: { name: true, unit: true } } } } } }),
  ]);
  return {
    requests, issued, pharmacies, used, open: a.status === "ADMITTED",
    stores: stores.map((s) => ({ id: s.id, name: s.name, items: [...new Map(s.stockBalances.map((b) => [b.batch.item.id, b.batch.item])).values()].sort((x, y) => x.name.localeCompare(y.name)) })),
  };
}

/** Asks for the current medicines, by the quantities typed beside them. */
export async function askPharmacy(actor: Actor, admissionId: string, input: { storeId: string; urgent: boolean; quantities: Record<string, string>; requestKey: string }) {
  const a = await wardAdmission(actor, admissionId);
  const now = new Date();
  const lines = (await chartLines([a.id])).filter((l) => running(l, now) && l.itemId && input.quantities[l.id]?.trim());
  if (!lines.length) throw new Invalid("Enter how much of at least one medicine.");
  const stay = await getDb().bedStay.findFirst({ where: { admissionId: a.id, toAt: null }, select: { bed: { select: { location: { select: { departmentId: true } } } } } });
  return requestMedicines(actor, {
    storeId: input.storeId || undefined, visitId: a.visitId, departmentId: stay?.bed.location.departmentId ?? a.departmentId, priority: input.urgent ? "URGENT" : "ROUTINE", requestKey: input.requestKey,
    lines: lines.map((l) => ({ itemId: l.itemId!, prescriptionLineId: l.id, quantity: input.quantities[l.id].trim() })),
  });
}

/** Records consumables used for the patient, from the person's own ward store. */
export async function takeFromStore(actor: Actor, admissionId: string, input: { storeId: string; itemId: string; quantity: string; requestKey: string }) {
  const a = await wardAdmission(actor, admissionId);
  const own = grantsFor(actor.grants, "stock", "read").flatMap((g) => (g.departmentId ? [g.departmentId] : []));
  const store = uuid(input.storeId) ? await getDb().store.findFirst({ where: { id: input.storeId, branchId: a.branchId, kind: "DEPARTMENT", departmentId: { in: own } }, select: { id: true } }) : null;
  if (!store) throw new Invalid("Choose a store of your own ward.");
  await requireAtBranch(actor, "stock", "read", a.branchId);
  return getDb().$transaction((tx) => consumeItems(tx, actor, { storeId: store.id, accountId: a.accountId, patientId: a.patientId, items: [{ itemId: input.itemId, quantity: input.quantity }], requestKey: input.requestKey }));
}

export { closeMedicineRequest, receiveMedicines, returnFromWard };
