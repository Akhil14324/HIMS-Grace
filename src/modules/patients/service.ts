import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { code, Invalid, text } from "@/modules/access/errors";
import { auditDenied, authorize, permits, type Actor } from "@/modules/access/service";
import { auditedChange, recordAudit } from "@/modules/audit/service";
import { getDb } from "@/server/db/client";

import { consentHistory, currentPolicies } from "./consent";
import { checkRegistration, formatUhid, IDENTIFIER_TYPES, normaliseMobile, SEXES, type RegistrationInput } from "./policy";
import * as repository from "./repository";
import { actingBranch, by, writablePatient } from "./write";

export async function searchPatients(actor: Actor, query: string) {
  const access = await authorize(actor, "patient", "read");
  const text = query.trim();
  if (text.length < 2) return [];
  const results = await repository.searchScoped(access, normaliseMobile(text) ?? text);
  // What was typed is patient information, so only the count is kept.
  await recordAudit({ ...by(actor), action: "patient.search", outcome: "SUCCESS", entityType: "patient", metadata: { results: results.length } });
  return results;
}

const PATIENT_STATUSES = ["ACTIVE", "TEMPORARY", "INACTIVE", "DECEASED"];

/** The patient directory. Filters that are not recognised are ignored. */
export async function browsePatients(actor: Actor, input: Partial<repository.Filters> = {}, requested = 1) {
  const access = await authorize(actor, "patient", "read");
  const typed = String(input.q ?? "").trim().slice(0, 80);
  const filters: repository.Filters = {
    q: typed.length < 2 ? "" : (normaliseMobile(typed) ?? typed),
    status: PATIENT_STATUSES.includes(input.status ?? "") ? input.status! : "",
    sex: SEXES.find((s) => s === input.sex) ?? "",
    branchId: /^[0-9a-f-]{36}$/i.test(input.branchId ?? "") ? input.branchId! : "",
  };
  const page = Number.isInteger(requested) && requested > 0 ? requested : 1;
  const { total, rows } = await repository.directoryScoped(access, filters, page);
  await recordAudit({
    ...by(actor), action: filters.q ? "patient.search" : "patient.list", outcome: "SUCCESS", entityType: "patient",
    metadata: { results: rows.length, total, page },
  });
  return {
    filters: { ...filters, q: typed }, page, total, pages: Math.max(1, Math.ceil(total / repository.PAGE_SIZE)),
    rows: rows.map((p) => ({
      id: p.id, uhid: p.uhid, name: [p.givenName, p.familyName].filter(Boolean).join(" "), sex: p.sex.toLowerCase(),
      born: p.dateOfBirth?.getUTCFullYear() ?? null, status: p.status.toLowerCase(),
    })),
  };
}

export async function directoryBranches(actor: Actor) {
  const rows = await repository.branchesScoped(await authorize(actor, "patient", "read"));
  return rows
    .map((r) => ({ id: r.registeredBranchId, name: `${r.registeredBranch.hospital.name} · ${r.registeredBranch.name}` }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The patient, or null when there is none *or* it is out of the caller's reach. */
export async function getPatient(actor: Actor, id: string) {
  const access = await authorize(actor, "patient", "read");
  const patient = await repository.findScoped(access, id);
  if (!patient) {
    if (await repository.idExists(id)) await auditDenied(actor, "patient", "read", id);
    return null;
  }
  const emergency = access.emergencyPatientIds.includes(id)
    && !(await repository.findScoped({ ...access, emergencyPatientIds: [] }, id));
  const ids = await repository.groupIds(id);

  // Allergies and history need their own permission, checked against the same patient.
  let history: Awaited<ReturnType<typeof repository.clinicalHistory>> | null = null;
  if (permits(actor, "clinical-history", "read")) {
    const clinical = await authorize(actor, "clinical-history", "read");
    if (await repository.findScoped(clinical, id)) history = await repository.clinicalHistory(ids);
  }
  // Insurance likewise: emergency access does not open it.
  let coverage: Awaited<ReturnType<typeof repository.coverages>> | null = null;
  if (permits(actor, "coverage", "read")) {
    const insurance = await authorize(actor, "coverage", "read");
    if (await repository.findScoped(insurance, id)) coverage = await repository.coverages(ids);
  }

  await recordAudit({
    ...by(actor), action: "patient.view", outcome: "SUCCESS", entityType: "patient", entityId: id, patientId: id,
    metadata: { emergency, history: !!history },
  });
  const merged = await getDb().patient.findMany({ where: { mergedIntoId: id }, select: { uhid: true } });
  // Who changed what, for those who may make corrections.
  const changes = permits(actor, "patient", "update")
    ? await getDb().patientHistory.findMany({
      where: { patientId: { in: ids }, NOT: { reason: { startsWith: "merge:" } } },
      select: { id: true, changedAt: true, changedFields: true, previousValues: true, reason: true, changedBy: { select: { name: true } } },
      orderBy: { changedAt: "desc" }, take: 50,
    })
    : null;
  return {
    ...patient, emergency, history, coverage, changes,
    consents: await consentHistory(ids),
    policies: await currentPolicies(),
    allergyStatus: await repository.allergyStatusOf(ids, patient.allergyStatus),
    contacts: await repository.contacts(ids),
    identifiers: await repository.identifiers(ids),
    mergedUhids: merged.map((m) => m.uhid),
  };
}

/** For emergency access only, which must name a patient outside the caller's reach. */
export const resolvePatientId = (uhid: string) => repository.idByUhid(uhid.trim().toUpperCase());

export interface NewPatient extends RegistrationInput {
  identifierType: string;
  identifierValue: string;
  /** Why a new record is right although possible duplicates were shown. */
  duplicateReason: string;
}

export async function registerPatient(
  actor: Actor, input: NewPatient,
): Promise<{ matches: repository.Match[] } | { patient: { id: string; uhid: string } }> {
  const branchId = await actingBranch(actor, "patient", "create");
  const { problems, demographics, guardian } = checkRegistration(input, new Date());
  if (problems.length) throw new Invalid(problems.join(" "));

  const identifierValue = input.identifierValue.trim();
  const type = IDENTIFIER_TYPES.find((t) => t === input.identifierType);
  if (identifierValue && !type) throw new Invalid("Choose what kind of identifier that is.");
  const identifier = identifierValue && type ? { type, value: identifierValue.slice(0, 60) } : null;
  const reason = input.duplicateReason.trim().slice(0, 300);
  const name = [demographics.givenName, demographics.familyName].filter(Boolean).join(" ");

  return getDb().$transaction(async (tx) => {
    // Two desks registering the same person wait for each other here, so the second sees the first.
    for (const key of [demographics.mobile ?? name.toLowerCase(), name.toLowerCase()]) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"patient:" + key}))`;
    }
    // Temporary records are for someone not yet identified, so there is nothing to compare.
    const matches = input.temporary ? [] : await repository.possibleDuplicates(tx, { name, mobile: demographics.mobile, dateOfBirth: demographics.dateOfBirth, identifier });
    if (matches.length && reason.length < 10) return { matches };
    if (matches.some((m) => m.why === "Same identifier")) {
      throw new Invalid("That identifier already belongs to a patient. Open the existing record.");
    }

    const [{ n }] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('patient_uhid_seq') AS n`;
    const patient = await tx.patient.create({
      data: {
        ...demographics, uhid: formatUhid(n), status: input.temporary ? "TEMPORARY" : "ACTIVE",
        registeredBranchId: branchId, createdById: actor.userId,
        patientContacts: guardian ? { create: { ...guardian, isGuardian: true, isEmergency: true, createdById: actor.userId } } : undefined,
        patientIdentifiers: identifier ? { create: { ...identifier, createdById: actor.userId } } : undefined,
      },
      select: { id: true, uhid: true },
    });
    // What was typed stays on the patient record; the audit log holds only counts.
    if (matches.length) {
      await tx.patientHistory.create({ data: {
        patientId: patient.id, changedById: actor.userId, reason,
        changedFields: ["registered despite possible duplicates"], previousValues: {},
      } });
    }
    await recordAudit({
      ...by(actor), action: "patient.registered", outcome: "SUCCESS", entityType: "patient", entityId: patient.id,
      patientId: patient.id, branchId, metadata: { temporary: input.temporary, duplicatesOverridden: matches.length },
    }, tx);
    return { patient };
  });
}

const CHANGEABLE = [
  "givenName", "familyName", "sex", "dateOfBirth", "dobEstimated", "mobile", "noMobileReason", "email",
  "addressLine", "city", "state", "postalCode",
] as const;

/** Corrects demographics, keeping what was there before. Completing a temporary record activates it. */
export async function updateDemographics(actor: Actor, id: string, input: RegistrationInput, change: { version: number; reason: string }) {
  const current = await writablePatient(actor, id);
  const branchId = await actingBranch(actor, "patient", "update", id);
  const why = text(change.reason, "Reason for the change", 300);
  const hasGuardian = (await repository.contacts(await repository.groupIds(id))).some((c) => c.isGuardian);
  const stillTemporary = current.status === "TEMPORARY" && input.temporary;
  const { problems, demographics, guardian } = checkRegistration({ ...input, temporary: stillTemporary }, new Date(), hasGuardian);
  // The form holds the stored date; an unchanged estimate stays an estimate.
  if (demographics.dateOfBirth?.getTime() === current.dateOfBirth?.getTime()) demographics.dobEstimated = current.dobEstimated;
  if (problems.length) throw new Invalid(problems.join(" "));

  const same = (a: unknown, b: unknown) => (a instanceof Date ? a.toISOString() : a) === (b instanceof Date ? b.toISOString() : b);
  const changed = CHANGEABLE.filter((f) => !same(current[f], demographics[f]));
  const status = current.status === "TEMPORARY" && !stillTemporary ? "ACTIVE" : current.status;
  if (!changed.length && status === current.status && !guardian) throw new Invalid("Nothing was changed.");
  const previous = Object.fromEntries([...changed.map((f) => [f, current[f]] as const), ["status", current.status] as const]);

  await getDb().$transaction(async (tx) => {
    const { count } = await tx.patient.updateMany({
      where: { id, version: change.version },
      data: { ...demographics, status, version: { increment: 1 }, updatedById: actor.userId },
    });
    if (!count) throw new Invalid("Someone else changed this record. Reload and try again.");
    if (guardian) await tx.patientContact.create({ data: { patientId: id, ...guardian, isGuardian: true, createdById: actor.userId } });
    await tx.patientHistory.create({
      data: {
        patientId: id, changedById: actor.userId, reason: why,
        changedFields: [...changed, ...(status !== current.status ? ["status"] : []), ...(guardian ? ["guardian"] : [])],
        previousValues: JSON.parse(JSON.stringify(previous)) as Prisma.InputJsonValue,
      },
    });
    await recordAudit({ ...by(actor), action: "patient.updated", outcome: "SUCCESS", entityType: "patient", entityId: id, patientId: id, branchId, metadata: { fields: changed } }, tx);
  });
}

export async function addContact(actor: Actor, patientId: string, input: { name: string; relationship: string; phone: string; isGuardian: boolean }) {
  await writablePatient(actor, patientId);
  const branchId = await actingBranch(actor, "patient", "update", patientId);
  const phone = normaliseMobile(input.phone);
  if (!phone) throw new Invalid("Phone number needs at least 10 digits.");
  const data = { patientId, name: text(input.name, "Name"), relationship: text(input.relationship, "Relationship", 60), phone, isGuardian: input.isGuardian, isEmergency: true, createdById: actor.userId };
  await auditedChange(actor, { action: "patient.contact_added", entityType: "patient_contact", branchId }, (tx) => tx.patientContact.create({ data }));
}

/** An identifier learnt after registration. The database refuses one already in use. */
export async function addIdentifier(actor: Actor, patientId: string, input: { type: string; value: string }) {
  await writablePatient(actor, patientId);
  const branchId = await actingBranch(actor, "patient", "update", patientId);
  const type = IDENTIFIER_TYPES.find((t) => t === input.type);
  if (!type) throw new Invalid("Choose what kind of identifier that is.");
  const data = { patientId, type, value: text(input.value, "Number", 60), createdById: actor.userId };
  await auditedChange(actor, { action: "patient.identifier_added", entityType: "patient_identifier", branchId }, (tx) => tx.patientIdentifier.create({ data }));
}

/* Allergies and history. Entries are unverified until a clinician confirms them. */

export async function addAllergy(actor: Actor, patientId: string, input: { substance: string; reaction: string; severity: string }) {
  await writablePatient(actor, patientId);
  const branchId = await actingBranch(actor, "clinical-history", "create", patientId);
  const data = {
    patientId, substance: text(input.substance, "Substance"), reaction: input.reaction.trim().slice(0, 200) || null,
    severity: ["MILD", "MODERATE", "SEVERE"].includes(input.severity) ? input.severity : null, recordedById: actor.userId,
  };
  const ids = await repository.groupIds(patientId);
  // An allergy to a medicine we know can be checked when prescribing.
  const medicine = await getDb().item.findFirst({
    where: { isMedicine: true, genericName: { not: null }, OR: [
      { genericName: { equals: data.substance, mode: "insensitive" } }, { name: { startsWith: data.substance, mode: "insensitive" } },
    ] },
    select: { genericName: true }, orderBy: { genericName: "asc" },
  });
  const same = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
  await auditedChange(actor, { action: "allergy.recorded", entityType: "patient_allergy", branchId }, async (tx) => {
    // One at a time for a patient, so that two people cannot both add it.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"allergy:" + patientId}))`;
    const active = await tx.patientAllergy.findMany({ where: { patientId: { in: ids }, status: "ACTIVE" }, select: { substance: true } });
    if (active.some((a) => same(a.substance) === same(data.substance))) {
      throw new Invalid("That allergy is already recorded. To replace it, mark the old entry as entered in error first.");
    }
    await tx.patient.update({ where: { id: patientId }, data: { allergyStatus: "RECORDED" } });
    return tx.patientAllergy.create({ data: { ...data, genericName: medicine?.genericName?.toLowerCase() ?? null } });
  });
}

/** For checking a medicine before it is prescribed. The caller has checked that the person treats this patient. */
export const knownAllergies = (patientId: string, db: Prisma.TransactionClient) => db.patientAllergy.findMany({
  where: { status: "ACTIVE", patient: { OR: [{ id: patientId }, { mergedIntoId: patientId }] } },
  select: { substance: true, genericName: true, reaction: true },
});

export async function recordNoKnownAllergies(actor: Actor, patientId: string) {
  await writablePatient(actor, patientId);
  const branchId = await actingBranch(actor, "clinical-history", "create", patientId);
  const ids = await repository.groupIds(patientId);
  await auditedChange(actor, { action: "allergy.none_known", entityType: "patient", branchId }, async (tx) => {
    if (await tx.patientAllergy.count({ where: { patientId: { in: ids }, status: "ACTIVE" } })) {
      throw new Invalid("Allergies are already recorded for this patient.");
    }
    return tx.patient.update({ where: { id: patientId }, data: { allergyStatus: "NONE_KNOWN" } });
  });
}

/** Kinds of history that stay with the patient from visit to visit. */
export const CONDITION_KINDS = ["PAST", "SURGICAL", "FAMILY", "SOCIAL", "MEDICINE"] as const;

export async function addCondition(actor: Actor, patientId: string, description: string, kind = "PAST") {
  const chosen = CONDITION_KINDS.find((k) => k === kind);
  if (!chosen) throw new Invalid("Choose the kind of history.");
  await writablePatient(actor, patientId);
  const branchId = await actingBranch(actor, "clinical-history", "create", patientId);
  const data = { patientId, description: text(description, "Condition", 300), kind: chosen, recordedById: actor.userId };
  await auditedChange(actor, { action: "condition.recorded", entityType: "patient_condition", branchId }, (tx) => tx.patientCondition.create({ data }));
}

/** Allergies and history of a patient and the records merged into them, for clinical screens. Null when out of reach. */
export async function clinicalSummary(actor: Actor, patientId: string) {
  const access = await authorize(actor, "clinical-history", "read");
  if (!(await repository.findScoped(access, patientId))) return null;
  return repository.summaryOf(patientId);
}

/** Confirms an entry, or marks it as entered in error. Entries are never deleted. */
export async function reviewClinicalEntry(actor: Actor, patientId: string, kind: "allergy" | "condition", entryId: string, outcome: "verify" | "error") {
  await writablePatient(actor, patientId);
  const branchId = await actingBranch(actor, "clinical-history", outcome === "verify" ? "approve" : "update", patientId);
  const ids = await repository.groupIds(patientId);
  const where = { id: entryId, patientId: { in: ids }, status: "ACTIVE" as const };
  const data = outcome === "verify" ? { verifiedById: actor.userId } : { status: "ENTERED_IN_ERROR" as const };
  await auditedChange(actor, { action: `${kind}.${outcome === "verify" ? "verified" : "entered_in_error"}`, entityType: `patient_${kind}`, branchId }, async (tx) => {
    const { count } = kind === "allergy"
      ? await tx.patientAllergy.updateMany({ where, data: outcome === "verify" ? { ...data, verifiedAt: new Date() } : data })
      : await tx.patientCondition.updateMany({ where, data });
    if (!count) throw new Invalid("That entry is not on this patient's record.");
    // With the last allergy withdrawn, nothing is known either way.
    if (kind === "allergy" && outcome === "error" && !(await tx.patientAllergy.count({ where: { patientId: { in: ids }, status: "ACTIVE" } }))) {
      await tx.patient.updateMany({ where: { id: { in: ids } }, data: { allergyStatus: "NOT_ASKED" } });
    }
    return { id: entryId };
  });
}

/* Insurance details. */

export async function addCoverage(actor: Actor, patientId: string, input: { payerName: string; tpaName: string; policyNumber: string; relationship: string; validTo: string }) {
  await writablePatient(actor, patientId);
  const branchId = await actingBranch(actor, "coverage", "create", patientId);
  const validTo = input.validTo ? new Date(`${input.validTo}T00:00:00Z`) : null;
  if (validTo && Number.isNaN(validTo.getTime())) throw new Invalid("That end date is not valid.");
  const data = {
    patientId, payerName: text(input.payerName, "Insurer"), tpaName: input.tpaName.trim().slice(0, 120) || null,
    policyNumber: code(input.policyNumber.replace(/[\s/]/g, "-"), "Policy number"),
    relationshipToHolder: text(input.relationship, "Relationship to policy holder", 60), validTo, createdById: actor.userId,
  };
  await auditedChange(actor, { action: "coverage.added", entityType: "patient_coverage", branchId }, (tx) => tx.patientCoverage.create({ data }));
}

export async function endCoverage(actor: Actor, patientId: string, coverageId: string) {
  await writablePatient(actor, patientId);
  const branchId = await actingBranch(actor, "coverage", "update", patientId);
  const ids = await repository.groupIds(patientId);
  await auditedChange(actor, { action: "coverage.ended", entityType: "patient_coverage", branchId }, async (tx) => {
    const { count } = await tx.patientCoverage.updateMany({ where: { id: coverageId, patientId: { in: ids } }, data: { isActive: false, updatedById: actor.userId } });
    if (!count) throw new Invalid("That policy is not on this patient's record.");
    return { id: coverageId };
  });
}

/** For booking and check-in: a record the caller may add to, for someone who can still attend. */
export async function attendingPatient(actor: Actor, id: string) {
  const patient = await writablePatient(actor, id);
  if (patient.status === "DECEASED" || patient.status === "INACTIVE") {
    throw new Invalid(`This record is marked ${patient.status.toLowerCase()}.`);
  }
  return patient;
}

/** A death, or its undoing, on the patient's own record. The discharge that says so has checked its permission. */
export async function markDeceased(tx: Prisma.TransactionClient, actor: Actor, patient: { patientId: string; branchId: string }, at: Date | null) {
  const { count } = await tx.patient.updateMany({
    where: { id: patient.patientId, status: at ? { in: ["ACTIVE", "TEMPORARY"] } : "DECEASED" },
    data: { status: at ? "DECEASED" : "ACTIVE", deceasedAt: at, version: { increment: 1 }, updatedById: actor.userId },
  });
  if (count) await recordAudit({ actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, action: at ? "patient.deceased" : "patient.deceased_undone", outcome: "SUCCESS", entityType: "patient", entityId: patient.patientId, patientId: patient.patientId, branchId: patient.branchId }, tx);
}

export interface PatientLabel {
  id: string;
  uhid: string;
  name: string;
}

/**
 * Names for a list of appointments or queue places. Only patients the caller's patient permission
 * already opens are named; for anyone else there is no entry.
 */
export async function patientLabels(actor: Actor, ids: string[]): Promise<Map<string, PatientLabel>> {
  if (!ids.length || !permits(actor, "patient", "read")) return new Map();
  return labelled(await repository.labelsScoped(await authorize(actor, "patient", "read"), [...new Set(ids)]));
}

const labelled = (rows: { id: string; uhid: string; givenName: string | null; familyName: string | null }[]) =>
  new Map(rows.map((p) => [p.id, { id: p.id, uhid: p.uhid, name: [p.givenName, p.familyName].filter(Boolean).join(" ") }]));

/**
 * A doctor may know who is booked with them before arrival (decision G5). Gives the name and
 * Patient ID only, and opens nothing: the record still needs a care relationship.
 */
export async function bookedPatientLabels(actor: Actor, ids: string[]): Promise<Map<string, PatientLabel>> {
  const branches = actor.grants.filter((g) => g.role === "DOCTOR" && g.resource === "appointment" && g.action === "read" && g.branchId);
  if (!ids.length || !branches.length) return new Map();
  return labelled(await repository.labelsBookedWith(actor.userId, branches.map((g) => g.branchId!), [...new Set(ids)]));
}

/**
 * For rules about new work on a record. Returns two facts and no patient data: whether the record
 * still takes work, and whether it has insurance in force.
 */
export async function patientWorkState(patientId: string, on: Date, tx: Prisma.TransactionClient) {
  const patient = await tx.patient.findUnique({
    where: { id: patientId },
    select: {
      status: true,
      patientCoverages: {
        where: { isActive: true, AND: [
          { OR: [{ validFrom: null }, { validFrom: { lte: on } }] }, { OR: [{ validTo: null }, { validTo: { gte: new Date(on.toISOString().slice(0, 10)) } }] },
        ] },
        select: { id: true }, take: 1,
      },
    },
  });
  return {
    open: !!patient && patient.status !== "MERGED" && patient.status !== "INACTIVE" && patient.status !== "DECEASED",
    insured: !!patient?.patientCoverages.length,
  };
}
