/** Patient queries. Reads that return patient data take the caller's access and filter in the database. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { patientWhere, type Access } from "@/modules/access/policy";
import { getDb } from "@/server/db/client";

const demographics = {
  id: true, uhid: true, givenName: true, familyName: true, sex: true, dateOfBirth: true, dobEstimated: true,
  mobile: true, noMobileReason: true, email: true, addressLine: true, city: true, state: true, postalCode: true,
  status: true, allergyStatus: true, mergedIntoId: true, registeredBranchId: true, version: true,
} satisfies Prisma.PatientSelect;

export type PatientRow = Prisma.PatientGetPayload<{ select: typeof demographics }>;

const nameOrId = (text: string): Prisma.PatientWhereInput[] => [
  { uhid: text.toUpperCase() },
  { mobile: text },
  { AND: text.split(/\s+/).map((word) => ({ OR: [
    { givenName: { contains: word, mode: "insensitive" as const } },
    { familyName: { contains: word, mode: "insensitive" as const } },
  ] })) },
];

export function searchScoped(access: Access, text: string) {
  return getDb().patient.findMany({
    where: { AND: [
      patientWhere(access),
      { status: { not: "MERGED" } },
      // A retired Patient ID finds the record it was merged into.
      { OR: [...nameOrId(text), { patientsAsMergedInto: { some: { uhid: text.toUpperCase() } } }] },
    ] },
    select: demographics,
    orderBy: [{ givenName: "asc" }, { uhid: "asc" }],
    take: 20,
  });
}

export const PAGE_SIZE = 20;

export interface Filters {
  q: string;
  status: string;
  sex: string;
  branchId: string;
}

/** One page of the directory, newest first, within the caller's reach. Merged records are left out. */
export async function directoryScoped(access: Access, filters: Filters, page: number) {
  const where: Prisma.PatientWhereInput = { AND: [
    patientWhere(access),
    { status: filters.status ? (filters.status as "ACTIVE") : { not: "MERGED" } },
    filters.sex ? { sex: filters.sex as "FEMALE" } : {},
    filters.branchId ? { registeredBranchId: filters.branchId } : {},
    filters.q ? { OR: [...nameOrId(filters.q), { patientsAsMergedInto: { some: { uhid: filters.q.toUpperCase() } } }] } : {},
  ] };
  const [total, rows] = await Promise.all([
    getDb().patient.count({ where }),
    getDb().patient.findMany({ where, select: demographics, orderBy: [{ createdAt: "desc" }, { uhid: "desc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
  ]);
  return { total, rows };
}

/** Branches that have a patient the caller can see, for the filter. */
export const branchesScoped = (access: Access) => getDb().patient.findMany({
  where: patientWhere(access),
  distinct: ["registeredBranchId"],
  select: { registeredBranchId: true, registeredBranch: { select: { name: true, hospital: { select: { name: true } } } } },
});

export const findScoped = (access: Access, id: string) =>
  getDb().patient.findFirst({ where: { AND: [{ id }, patientWhere(access)] }, select: demographics });

export const labelsScoped = (access: Access, ids: string[]) => getDb().patient.findMany({
  where: { AND: [{ id: { in: ids } }, patientWhere(access)] },
  select: { id: true, uhid: true, givenName: true, familyName: true },
});

/** Name and Patient ID only, of patients this doctor has an appointment still to come with. */
export const labelsBookedWith = (userId: string, branchIds: string[], ids: string[]) => getDb().patient.findMany({
  where: { id: { in: ids }, appointments: { some: { providerId: userId, branchId: { in: branchIds }, status: { in: ["BOOKED", "CONFIRMED"] } } } },
  select: { id: true, uhid: true, givenName: true, familyName: true },
});

/** The record and everything merged into it. */
export async function groupIds(id: string): Promise<string[]> {
  const rows = await getDb().patient.findMany({ where: { mergedIntoId: id }, select: { id: true } });
  return [id, ...rows.map((r) => r.id)];
}

export async function clinicalHistory(ids: string[]) {
  return {
    allergies: await getDb().patientAllergy.findMany({
      where: { patientId: { in: ids }, status: "ACTIVE" },
      select: { id: true, substance: true, reaction: true, severity: true, verifiedById: true },
      orderBy: { createdAt: "asc" },
    }),
    conditions: await getDb().patientCondition.findMany({
      where: { patientId: { in: ids }, status: "ACTIVE" },
      select: { id: true, description: true, verifiedById: true },
      orderBy: { createdAt: "asc" },
    }),
  };
}

/** In one question for the whole group: a recorded allergy on any of the records wins. */
export async function summaryOf(id: string) {
  const who = { select: { name: true } } as const;
  const rows = await getDb().patient.findMany({
    where: { OR: [{ id }, { mergedIntoId: id }] },
    select: {
      id: true, allergyStatus: true,
      patientAllergies: {
        where: { status: "ACTIVE" }, orderBy: { createdAt: "asc" },
        select: { id: true, substance: true, genericName: true, reaction: true, severity: true, recordedBy: who },
      },
      patientConditions: { where: { status: "ACTIVE" }, orderBy: { createdAt: "asc" }, select: { id: true, description: true, kind: true, recordedBy: who } },
    },
  });
  return {
    status: rows.some((r) => r.allergyStatus === "RECORDED") ? "RECORDED" as const : rows.find((r) => r.id === id)?.allergyStatus ?? "NOT_ASKED" as const,
    allergies: rows.flatMap((r) => r.patientAllergies), conditions: rows.flatMap((r) => r.patientConditions),
  };
}

export const contacts = (ids: string[]) => getDb().patientContact.findMany({
  where: { patientId: { in: ids } },
  select: { id: true, name: true, relationship: true, phone: true, isGuardian: true, isEmergency: true },
  orderBy: { createdAt: "asc" },
});

export const identifiers = (ids: string[]) => getDb().patientIdentifier.findMany({
  where: { patientId: { in: ids }, isActive: true }, select: { id: true, type: true, value: true, issuer: true },
});

export const coverages = (ids: string[]) => getDb().patientCoverage.findMany({
  where: { patientId: { in: ids } },
  select: { id: true, payerName: true, tpaName: true, policyNumber: true, relationshipToHolder: true, validTo: true, isActive: true },
  orderBy: { createdAt: "asc" },
});

/** One allergy status for a group: a recorded allergy on any of the records wins. */
export async function allergyStatusOf(ids: string[], own: PatientRow["allergyStatus"]) {
  const recorded = await getDb().patient.count({ where: { id: { in: ids }, allergyStatus: "RECORDED" } });
  return recorded ? "RECORDED" : own;
}

/** Existence only, with no patient data: for auditing refusals and for emergency access. */
export const idExists = async (id: string) => !!(await getDb().patient.findUnique({ where: { id }, select: { id: true } }));
export async function idByUhid(uhid: string): Promise<string | null> {
  const row = await getDb().patient.findUnique({ where: { uhid }, select: { id: true, mergedIntoId: true } });
  return row?.mergedIntoId ?? row?.id ?? null;
}

export interface Match {
  id: string;
  uhid: string;
  name: string;
  age: string;
  mobile: string;
  why: string;
}

/**
 * Records that may be the same person: same identifier, same mobile, or a similar name born
 * around the same time. A merged record is reported as the one it was merged into.
 */
export async function possibleDuplicates(
  db: Prisma.TransactionClient,
  input: { name: string; mobile: string | null; dateOfBirth: Date | null; identifier?: { type: string; value: string } | null },
): Promise<Match[]> {
  const why = new Map<string, string>();
  const add = (ids: { id: string }[], reason: string) => ids.forEach(({ id }) => why.has(id) || why.set(id, reason));

  if (input.identifier) {
    add((await db.patientIdentifier.findMany({
      where: { isActive: true, type: input.identifier.type as "ABHA", value: input.identifier.value },
      select: { patientId: true },
    })).map((r) => ({ id: r.patientId })), "Same identifier");
  }
  if (input.mobile) add(await db.patient.findMany({ where: { mobile: input.mobile }, select: { id: true }, take: 10 }), "Same mobile number");

  const born = input.dateOfBirth?.toISOString().slice(0, 10) ?? null;
  add(await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM patient
    WHERE similarity(lower(concat_ws(' ', "givenName", "familyName")), lower(${input.name})) >= 0.5
      AND (${born}::date IS NULL OR "dateOfBirth" IS NULL OR abs("dateOfBirth" - ${born}::date) <= 800)
    ORDER BY similarity(lower(concat_ws(' ', "givenName", "familyName")), lower(${input.name})) DESC
    LIMIT 10`, "Similar name and age");

  if (!why.size) return [];
  const rows = await db.patient.findMany({
    where: { id: { in: [...why.keys()] } },
    select: { id: true, uhid: true, givenName: true, familyName: true, dateOfBirth: true, mobile: true, mergedInto: { select: { id: true, uhid: true } } },
  });
  const now = new Date().getUTCFullYear();
  const seen = new Set<string>();
  return rows.flatMap((r) => {
    const id = r.mergedInto?.id ?? r.id;
    if (seen.has(id)) return [];
    seen.add(id);
    return [{
      id, uhid: r.mergedInto?.uhid ?? r.uhid,
      name: [r.givenName, r.familyName].filter(Boolean).join(" "),
      age: r.dateOfBirth ? `about ${now - r.dateOfBirth.getUTCFullYear()}` : "age unknown",
      mobile: r.mobile ? `ending ${r.mobile.slice(-4)}` : "no mobile",
      why: why.get(r.id)!,
    }];
  });
}
