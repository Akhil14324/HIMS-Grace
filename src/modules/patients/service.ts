import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { code, Invalid, text } from "@/modules/access/errors";
import { AccessDenied, auditDenied, authorize, hospitalsWith, permits, type Actor } from "@/modules/access/service";
import { isDate, parseClock, zonedTime } from "@/modules/appointments/policy";
import { auditedChange, recordAudit } from "@/modules/audit/service";
import { payersOfBranch } from "@/modules/pricing/payers";
import { settingOf } from "@/modules/settings/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

import { consentHistory, currentPolicies } from "./consent";
import { ageOn, checkRegistration, CHILD_UNDER, formatUhid, IDENTIFIER_TYPES, normaliseMobile, SEXES, type RegistrationInput } from "./policy";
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
    .map((r) => ({ id: r.id, name: `${r.hospital.name} · ${r.name}` }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The patient, or null when there is none *or* it is out of the caller's reach. */
export async function getPatient(actor: Actor, id: string) {
  const access = await authorize(actor, "patient", "read");
  // Each needs its own permission, checked against the same patient. Emergency access does not open insurance.
  const also = async (resource: "clinical-history" | "coverage") =>
    permits(actor, resource, "read") && !!(await repository.findScoped(await authorize(actor, resource, "read"), id));
  const [patient, ids] = await Promise.all([repository.findScoped(access, id), repository.groupIds(id)]);
  if (!patient) {
    if (await repository.idExists(id)) await auditDenied(actor, "patient", "read", id);
    return null;
  }
  const [emergency, history, coverage, consents, policies, allergyStatus, contacts, identifiers, merged] = await Promise.all([
    access.emergencyPatientIds.includes(id) && repository.findScoped({ ...access, emergencyPatientIds: [] }, id).then((found) => !found),
    also("clinical-history").then((yes) => (yes ? repository.clinicalHistory(ids) : null)),
    also("coverage").then((yes) => (yes ? repository.coverages(ids) : null)),
    consentHistory(ids), currentPolicies(), repository.allergyStatusOf(ids, patient.allergyStatus), repository.contacts(ids), repository.identifiers(ids),
    getDb().patient.findMany({ where: { mergedIntoId: id }, select: { uhid: true } }),
  ]);
  await recordAudit({
    ...by(actor), action: "patient.view", outcome: "SUCCESS", entityType: "patient", entityId: id, patientId: id,
    metadata: { emergency, history: !!history },
  });
  return { ...patient, emergency, history, coverage, consents, policies, allergyStatus, contacts, identifiers, mergedUhids: merged.map((m) => m.uhid) };
}

/** Who changed what, for those who may make corrections. Read only when asked for. */
export async function patientChanges(actor: Actor, id: string) {
  await authorize(actor, "patient", "update");
  if (!(await repository.findScoped(await authorize(actor, "patient", "read"), id))) return [];
  return getDb().patientHistory.findMany({
    where: { patientId: { in: await repository.groupIds(id) }, OR: [{ reason: null }, { NOT: { reason: { startsWith: "merge:" } } }] },
    select: { id: true, changedAt: true, changedFields: true, previousValues: true, reason: true, changedBy: { select: { name: true } } },
    orderBy: { changedAt: "desc" }, take: 50,
  });
}

/** What the registration form offers and insists on at the caller's branch. */
export async function registrationChoices(actor: Actor, patientId?: string) {
  const place = { branchId: await actingBranch(actor, "patient", patientId ? "update" : "create", patientId) };
  const [titles, origins, languages, required] = await Promise.all([
    settingOf("registration.titles", place), settingOf("registration.origins", place), settingOf("registration.languages", place), settingOf("registration.required", place),
  ]);
  return { titles, origins, languages, required };
}

/** The payers a policy may be recorded for. */
export const coverageChoices = async (actor: Actor, patientId?: string) => payersOfBranch(await actingBranch(actor, "coverage", "create", patientId));

/** For emergency access only, which must name a patient outside the caller's reach. */
export const resolvePatientId = (uhid: string) => repository.idByUhid(uhid.trim().toUpperCase());

export interface NewPatient extends RegistrationInput {
  identifierType: string;
  identifierValue: string;
  /** Why a new record is right although possible duplicates were shown. */
  duplicateReason: string;
  /** Made with the form, so that pressing Register twice registers once. */
  requestKey?: string;
  noKnownAllergies?: boolean;
  allergy?: AllergyInput;
  coverage?: CoverageInput;
}

export async function registerPatient(
  actor: Actor, input: NewPatient,
): Promise<{ matches: repository.Match[] } | { patient: { id: string; uhid: string } }> {
  const branchId = await actingBranch(actor, "patient", "create");
  const requestKey = /^[0-9a-f-]{36}$/i.test(input.requestKey ?? "") ? input.requestKey! : null;
  const [prefix, required] = await Promise.all([settingOf("registration.idPrefix", {}), settingOf("registration.required", { branchId })]);
  const { problems, demographics, guardian } = checkRegistration(input, new Date(), false, required);
  // The optional parts save nothing when empty. What is typed there is checked before anything is saved.
  const typedAllergy = input.allergy?.substance.trim() ? input.allergy : null;
  const typedCoverage = input.coverage && (input.coverage.payerId || input.coverage.payerName.trim() || input.coverage.policyNumber.trim()) ? input.coverage : null;
  if (typedAllergy && input.noKnownAllergies) problems.push("Either name the allergy or tick No known allergies, not both.");
  if (problems.length) throw new Invalid(problems.join(" "));
  if (typedAllergy || input.noKnownAllergies) await actingBranch(actor, "clinical-history", "create");
  if (typedCoverage) await actingBranch(actor, "coverage", "create");
  const [allergy, coverage] = await Promise.all([typedAllergy && allergyData(typedAllergy), typedCoverage && coverageData(typedCoverage, branchId)]);

  const identifierValue = input.identifierValue.trim();
  const type = IDENTIFIER_TYPES.find((t) => t === input.identifierType);
  if (identifierValue && !type) throw new Invalid("Choose what kind of identifier that is.");
  const identifier = identifierValue && type ? { type, value: identifierValue.slice(0, 60) } : null;
  const reason = input.duplicateReason.trim().slice(0, 300);
  const name = [demographics.givenName, demographics.familyName].filter(Boolean).join(" ");

  return getDb().$transaction(async (tx) => {
    if (requestKey) {
      await lock(tx, `register:${requestKey}`);
      const already = await tx.patient.findUnique({ where: { requestKey }, select: { id: true, uhid: true, createdById: true } });
      if (already?.createdById === actor.userId) return { patient: { id: already.id, uhid: already.uhid } };
      if (already) throw new Invalid("Open the registration form again.");
    }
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
        ...demographics, uhid: formatUhid(n, prefix), requestKey, allergyStatus: allergy ? "RECORDED" : input.noKnownAllergies ? "NONE_KNOWN" : "NOT_ASKED", status: input.temporary ? "TEMPORARY" : "ACTIVE",
        registeredBranchId: branchId, createdById: actor.userId,
        patientContacts: guardian ? { create: { ...guardian, isEmergency: true, createdById: actor.userId } } : undefined,
        patientIdentifiers: identifier ? { create: { ...identifier, createdById: actor.userId } } : undefined,
      },
      select: { id: true, uhid: true },
    });
    const added = [
      allergy && { entityType: "patient_allergy", action: "allergy.recorded", id: (await tx.patientAllergy.create({ data: { ...allergy, patientId: patient.id, recordedById: actor.userId } })).id },
      coverage && { entityType: "patient_coverage", action: "coverage.added", id: (await tx.patientCoverage.create({ data: { ...coverage, patientId: patient.id, createdById: actor.userId } })).id },
    ];
    for (const row of added) if (row) await recordAudit({ ...by(actor), action: row.action, outcome: "SUCCESS", entityType: row.entityType, entityId: row.id, patientId: patient.id, branchId }, tx);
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
  "addressLine", "city", "state", "postalCode", "title", "mandal", "district", "origin", "preferredLanguage", "isVip",
] as const;

/** Corrects demographics, keeping what was there before. Completing a temporary record activates it. */
export async function updateDemographics(actor: Actor, id: string, input: RegistrationInput, change: { version: number; reason: string }) {
  const current = await writablePatient(actor, id);
  const branchId = await actingBranch(actor, "patient", "update", id);
  const why = text(change.reason, "Reason for the change", 300);
  const hasGuardian = (await repository.contacts(await repository.groupIds(id))).some((c) => c.isGuardian && c.isActive);
  const stillTemporary = current.status === "TEMPORARY" && input.temporary;
  const { problems, demographics, guardian } = checkRegistration({ ...input, temporary: stillTemporary }, new Date(), hasGuardian, await settingOf("registration.required", { branchId }));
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
    if (guardian) await tx.patientContact.create({ data: { patientId: id, ...guardian, isEmergency: true, createdById: actor.userId } });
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

export interface ContactInput {
  name: string;
  relationship: string;
  phone: string;
  isGuardian: boolean;
}

function contactData(input: ContactInput) {
  const phone = input.phone.trim() ? normaliseMobile(input.phone) : null;
  if (!phone && (input.phone.trim() || input.isGuardian)) throw new Invalid("Phone number needs at least 10 digits.");
  return { name: text(input.name, "Name"), relationship: text(input.relationship, "Relationship", 60), phone, isGuardian: input.isGuardian };
}

export async function addContact(actor: Actor, patientId: string, input: ContactInput) {
  await writablePatient(actor, patientId);
  const branchId = await actingBranch(actor, "patient", "update", patientId);
  const data = { ...contactData(input), patientId, isEmergency: true, createdById: actor.userId };
  await auditedChange(actor, { action: "patient.contact_added", entityType: "patient_contact", branchId }, (tx) => tx.patientContact.create({ data }));
}

/** Corrects a contact or switches it off. What it was stays in the patient's change history. */
export async function updateContact(actor: Actor, patientId: string, contactId: string, input: ContactInput & { isActive: boolean; version: number }) {
  const patient = await writablePatient(actor, patientId);
  const branchId = await actingBranch(actor, "patient", "update", patientId);
  const contacts = await repository.contacts(await repository.groupIds(patientId));
  const current = contacts.find((c) => c.id === contactId);
  if (!current) throw new Invalid("That contact is not on this patient's record.");
  const data = { ...contactData(input), isActive: input.isActive };
  const minor = !!patient.dateOfBirth && ageOn(patient.dateOfBirth, new Date()) < CHILD_UNDER;
  if (minor && current.isGuardian && !(data.isGuardian && data.isActive) && !contacts.some((c) => c.id !== contactId && c.isGuardian && c.isActive)) {
    throw new Invalid(`A patient under ${CHILD_UNDER} needs a guardian. Add the other guardian first.`);
  }
  const changed = (["name", "relationship", "phone", "isGuardian", "isActive"] as const).filter((f) => current[f] !== data[f]);
  if (!changed.length) throw new Invalid("Nothing was changed.");
  await auditedChange(actor, { action: "patient.contact_updated", entityType: "patient_contact", branchId, fields: changed }, async (tx) => {
    const { count } = await tx.patientContact.updateMany({ where: { id: contactId, version: input.version }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid("Someone else changed this contact. Reload and try again.");
    await tx.patientHistory.create({ data: {
      patientId, changedById: actor.userId, changedFields: changed.map((f) => `contact ${f}`), previousValues: Object.fromEntries(changed.map((f) => [`contact ${f}`, current[f]])),
    } });
    return { id: contactId };
  });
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

export interface AllergyInput {
  substance: string;
  reaction: string;
  severity: string;
}

async function allergyData(input: AllergyInput) {
  const substance = text(input.substance, "Substance");
  // An allergy to a medicine we know can be checked when prescribing.
  const medicine = await getDb().item.findFirst({
    where: { isMedicine: true, genericName: { not: null }, OR: [
      { genericName: { equals: substance, mode: "insensitive" } }, { name: { startsWith: substance, mode: "insensitive" } },
    ] },
    select: { genericName: true }, orderBy: { genericName: "asc" },
  });
  return {
    substance, reaction: input.reaction.trim().slice(0, 200) || null, genericName: medicine?.genericName?.toLowerCase() ?? null,
    severity: ["MILD", "MODERATE", "SEVERE"].includes(input.severity) ? input.severity : null,
  };
}

export async function addAllergy(actor: Actor, patientId: string, input: AllergyInput) {
  await writablePatient(actor, patientId);
  const branchId = await actingBranch(actor, "clinical-history", "create", patientId);
  const data = { ...await allergyData(input), patientId, recordedById: actor.userId };
  const ids = await repository.groupIds(patientId);
  const same = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
  await auditedChange(actor, { action: "allergy.recorded", entityType: "patient_allergy", branchId }, async (tx) => {
    // One at a time for a patient, so that two people cannot both add it.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"allergy:" + patientId}))`;
    const active = await tx.patientAllergy.findMany({ where: { patientId: { in: ids }, status: "ACTIVE" }, select: { substance: true } });
    if (active.some((a) => same(a.substance) === same(data.substance))) {
      throw new Invalid("That allergy is already recorded. To replace it, mark the old entry as entered in error first.");
    }
    await tx.patient.update({ where: { id: patientId }, data: { allergyStatus: "RECORDED" } });
    return tx.patientAllergy.create({ data });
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

export async function addCondition(actor: Actor, patientId: string, description: string, kind = "PAST", since = "") {
  const chosen = CONDITION_KINDS.find((k) => k === kind);
  if (!chosen) throw new Invalid("Choose the kind of history.");
  const sinceDate = dateOf(since, "Since");
  if (sinceDate && sinceDate > new Date()) throw new Invalid("Since cannot be in the future.");
  await writablePatient(actor, patientId);
  const branchId = await actingBranch(actor, "clinical-history", "create", patientId);
  const data = { patientId, description: text(description, "Condition", 300), kind: chosen, sinceDate, recordedById: actor.userId };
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

export interface CoverageInput {
  /** From the hospital's list of payers. Without it the insurer's name is typed. */
  payerId?: string;
  payerName: string;
  tpaName: string;
  policyNumber: string;
  memberId?: string;
  relationship: string;
  validFrom?: string;
  validTo: string;
  letterNumber?: string;
  letterDate?: string;
  employeeName?: string;
  employeeNumber?: string;
}

function dateOf(value: string | undefined, label: string): Date | null {
  if (!value) return null;
  if (!isDate(value)) throw new Invalid(`${label} is not a valid date.`);
  return new Date(`${value}T00:00:00Z`);
}

async function coverageData(input: CoverageInput, branchId: string) {
  const payer = input.payerId ? (await payersOfBranch(branchId)).find((p) => p.id === input.payerId) : null;
  if (input.payerId && !payer) throw new Invalid("Choose a payer from the list.");
  const short = (value = "", max = 120) => value.trim().slice(0, max) || null;
  const validFrom = dateOf(input.validFrom, "Valid from"), validTo = dateOf(input.validTo, "Valid until");
  if (validFrom && validTo && validTo < validFrom) throw new Invalid("Valid until is before valid from.");
  const letterNumber = short(input.letterNumber, 60), letterDate = dateOf(input.letterDate, "Letter date");
  if (payer?.letterRequired && !(letterNumber && letterDate)) throw new Invalid(`${payer.name} needs the letter's number and date.`);
  const memberId = short(input.memberId, 60), employeeNumber = short(input.employeeNumber, 60);
  // Companies and schemes often have no policy: the person's own number there stands in for it.
  const policy = input.policyNumber.trim() || (payer && payer.type !== "INSURANCE" ? employeeNumber ?? memberId ?? letterNumber : null) || "";
  return {
    payerId: payer?.id ?? null, payerName: payer?.name ?? text(input.payerName, "Insurer"), tpaName: short(input.tpaName),
    policyNumber: code(policy.replace(/[\s/]/g, "-"), "Policy number"), memberId, relationshipToHolder: text(input.relationship, "Relationship to policy holder", 60),
    validFrom, validTo, letterNumber, letterDate, employeeName: short(input.employeeName), employeeNumber,
  };
}

export async function addCoverage(actor: Actor, patientId: string, input: CoverageInput) {
  await writablePatient(actor, patientId);
  const branchId = await actingBranch(actor, "coverage", "create", patientId);
  const data = { ...await coverageData(input, branchId), patientId, createdById: actor.userId };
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

/* Whether the record is in use. */

async function changeStatus(actor: Actor, id: string, input: { version: number; reason: string }, to: { status: "ACTIVE" | "TEMPORARY" | "INACTIVE" | "DECEASED"; deceasedAt: Date | null }, from: { status: string; deceasedAt: Date | null }, action: string, branchId: string) {
  const reason = text(input.reason, "Reason", 300);
  await getDb().$transaction(async (tx) => {
    const { count } = await tx.patient.updateMany({ where: { id, version: input.version, mergedIntoId: null }, data: { ...to, version: { increment: 1 }, updatedById: actor.userId } });
    if (!count) throw new Invalid("Someone else changed this record. Reload and try again.");
    await tx.patientHistory.create({ data: { patientId: id, changedById: actor.userId, reason, changedFields: ["status"], previousValues: { status: from.status, ...(from.deceasedAt ? { deceasedAt: from.deceasedAt.toISOString() } : {}) } } });
    await recordAudit({ ...by(actor), action, outcome: "SUCCESS", entityType: "patient", entityId: id, patientId: id, branchId }, tx);
  });
}

/** A doctor caring for the patient records the death. `at` is the date and time shown on the branch's clock. */
export async function markDeceased(actor: Actor, id: string, input: { date: string; time: string; reason: string; version: number }) {
  const patient = await writablePatient(actor, id);
  const branchId = await actingBranch(actor, "encounter", "approve", id);
  if (patient.status === "DECEASED") throw new Invalid("This record is already marked deceased.");
  const minute = parseClock(input.time);
  if (!isDate(input.date) || minute === null) throw new Invalid("Enter the date and time of death.");
  const { timezone } = await getDb().branch.findUniqueOrThrow({ where: { id: branchId }, select: { timezone: true } });
  const deceasedAt = zonedTime(input.date, minute, timezone);
  if (deceasedAt > new Date()) throw new Invalid("The time of death cannot be in the future.");
  if (patient.dateOfBirth && !patient.dobEstimated && input.date < patient.dateOfBirth.toISOString().slice(0, 10)) throw new Invalid("That is before the date of birth.");
  await changeStatus(actor, id, input, { status: "DECEASED", deceasedAt }, patient, "patient.deceased", branchId);
}

/** Whether the caller administers this patient's record: a Hospital Admin of where it was registered. */
export const mayChangeStatus = async (actor: Actor, patient: { registeredBranchId: string }) => permits(actor, "patient-merge", "approve")
  && (await hospitalsWith(actor, "patient-merge", "approve")).some((h) => h.branches.some((b) => b.id === patient.registeredBranchId));

/** A Hospital Admin takes back a wrong death, or switches a record off or on again. */
export async function setPatientActive(actor: Actor, id: string, active: boolean, input: { reason: string; version: number }) {
  const patient = await writablePatient(actor, id);
  if (!(await mayChangeStatus(actor, patient))) {
    await auditDenied(actor, "patient-merge", "approve", id);
    throw new AccessDenied();
  }
  const inUse = patient.status === "ACTIVE" || patient.status === "TEMPORARY";
  if (active === inUse) throw new Invalid(active ? "This record is already in use." : `This record is already marked ${patient.status.toLowerCase()}.`);
  if (!active && await getDb().visit.count({ where: { patientId: id, status: "OPEN" } })) throw new Invalid("This patient has an open visit. Finish it first.");
  // A record that was still temporary goes back to being temporary.
  const last = active ? await getDb().patientHistory.findFirst({ where: { patientId: id, changedFields: { equals: ["status"] } }, orderBy: { changedAt: "desc" } }) : null;
  const status = !active ? "INACTIVE" : (last?.previousValues as { status?: string } | null)?.status === "TEMPORARY" ? "TEMPORARY" : "ACTIVE";
  await changeStatus(actor, id, input, { status, deceasedAt: null }, patient, active ? "patient.reactivated" : "patient.deactivated", patient.registeredBranchId);
}

/** For booking and check-in: a record the caller may add to, for someone who can still attend. */
export async function attendingPatient(actor: Actor, id: string) {
  const patient = await writablePatient(actor, id);
  if (patient.status === "DECEASED" || patient.status === "INACTIVE") {
    throw new Invalid(`This record is marked ${patient.status.toLowerCase()}.`);
  }
  return patient;
}

const DIED_HERE = "Recorded at discharge";

/**
 * A death written on the patient's own record by a discharge, or taken back (`at` null) with it. The
 * discharge has checked its permission. A death recorded in another way is left as it is.
 */
export async function deathAtDischarge(tx: Prisma.TransactionClient, actor: Actor, patient: { patientId: string; branchId: string }, at: Date | null) {
  const id = patient.patientId;
  const now = await tx.patient.findUniqueOrThrow({ where: { id }, select: { status: true, deceasedAt: true } });
  const last = await tx.patientHistory.findFirst({ where: { patientId: id, changedFields: { equals: ["status"] } }, orderBy: { changedAt: "desc" } });
  if (at ? now.status === "DECEASED" : now.status !== "DECEASED" || last?.reason !== DIED_HERE) return;
  const before = (last?.previousValues as { status?: string } | null)?.status === "TEMPORARY" ? "TEMPORARY" : "ACTIVE";
  await tx.patient.update({ where: { id }, data: { status: at ? "DECEASED" : before, deceasedAt: at, version: { increment: 1 }, updatedById: actor.userId } });
  await tx.patientHistory.create({ data: {
    patientId: id, changedById: actor.userId, reason: at ? DIED_HERE : "Discharge undone", changedFields: ["status"],
    previousValues: { status: now.status, ...(now.deceasedAt ? { deceasedAt: now.deceasedAt.toISOString() } : {}) },
  } });
  await recordAudit({ ...by(actor), action: at ? "patient.deceased" : "patient.deceased_undone", outcome: "SUCCESS", entityType: "patient", entityId: id, patientId: id, branchId: patient.branchId }, tx);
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
