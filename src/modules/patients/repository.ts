/** Patient queries. Reads that return patient data take the caller's access and filter in the database. */
import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { patientWhere, type Access } from "@/modules/access/policy";
import { getDb } from "@/server/db/client";

const demographics = {
  id: true, uhid: true, givenName: true, familyName: true, sex: true, dateOfBirth: true, dobEstimated: true,
  mobile: true, noMobileReason: true, email: true, addressLine: true, city: true, state: true, postalCode: true,
  title: true, mandal: true, district: true, origin: true, preferredLanguage: true, isVip: true, deceasedAt: true,
  status: true, allergyStatus: true, mergedIntoId: true, registeredBranchId: true, version: true,
} satisfies Prisma.PatientSelect;

export type PatientRow = Prisma.PatientGetPayload<{ select: typeof demographics }>;

/** Reach without limits, so that a search may be answered from the patient table alone. */
const unlimited = (access: Access) => !Object.keys(patientWhere(access)).length;

/** Exactly as in the index patient_full_name_trgm_idx; written any other way, the whole table is read. */
const FULL_NAME = Prisma.sql`lower(p."givenName" || ' ' || coalesce(p."familyName", ''))`;

/**
 * Which patients a typed Patient ID, mobile or name means. Each part has its own index. Words of one
 * or two letters match the start of a name, because the index cannot find them inside one.
 */
function typed(text: string): Prisma.Sql {
  const id = text.toUpperCase();
  const parts = [
    Prisma.sql`p."uhid" = ${id}`,
    // A retired Patient ID finds the record it was merged into.
    Prisma.sql`p."id" = (SELECT m."mergedIntoId" FROM patient m WHERE m."uhid" = ${id})`,
  ];
  if (/^\d{10,15}$/.test(text)) parts.push(Prisma.sql`p."mobile" = ${text}`);
  // A name holds no long number, so an ID or a mobile is not looked for among names.
  if (!/\d{4}/.test(text)) {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6).map((w) => w.replace(/[\\%_]/g, "\\$&"));
    parts.push(Prisma.sql`(${Prisma.join(words.map((w) => (w.length > 2 ? Prisma.sql`${FULL_NAME} LIKE ${`%${w}%`}`
      : Prisma.sql`(${FULL_NAME} LIKE ${`${w}%`} OR ${FULL_NAME} LIKE ${`% ${w}%`})`)), " AND ")})`);
  }
  return Prisma.sql`(${Prisma.join(parts, " OR ")})`;
}

/** The IDs a search means, or null when there are too many to hand to another query. */
async function matching(text: string): Promise<string[] | null> {
  const rows = await getDb().$queryRaw<{ id: string }[]>`SELECT p."id" FROM patient p WHERE ${typed(text)} LIMIT 2001`;
  return rows.length > 2000 ? null : rows.map((r) => r.id);
}

/** For a very common name and a limited reach: the reach is what narrows it. */
const byWords = (text: string): Prisma.PatientWhereInput => ({ AND: text.split(/\s+/).filter(Boolean).map((word) => ({ OR: [
  { givenName: { contains: word, mode: "insensitive" as const } }, { familyName: { contains: word, mode: "insensitive" as const } },
] })) });

async function meant(text: string): Promise<Prisma.PatientWhereInput> {
  const ids = await matching(text);
  return ids ? { id: { in: ids } } : byWords(text);
}

export async function searchScoped(access: Access, text: string) {
  const orderBy: Prisma.PatientOrderByWithRelationInput[] = [{ givenName: "asc" }, { uhid: "asc" }];
  if (unlimited(access)) {
    const rows = await getDb().$queryRaw<{ id: string }[]>`
      SELECT p."id" FROM patient p WHERE ${typed(text)} AND p."status" <> 'MERGED' ORDER BY p."givenName", p."uhid" LIMIT 20`;
    return getDb().patient.findMany({ where: { id: { in: rows.map((r) => r.id) } }, select: demographics, orderBy });
  }
  return getDb().patient.findMany({ where: { AND: [patientWhere(access), { status: { not: "MERGED" } }, await meant(text)] }, select: demographics, orderBy, take: 20 });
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
  const skip = (page - 1) * PAGE_SIZE;
  // IDs begin with the time they were made, so this order needs no index of its own.
  const newest = { select: demographics, orderBy: { id: "desc" } } as const;
  if (filters.q && unlimited(access)) {
    const conditions = [
      typed(filters.q), filters.status ? Prisma.sql`p."status" = ${filters.status}::"PatientStatus"` : Prisma.sql`p."status" <> 'MERGED'`,
      ...(filters.sex ? [Prisma.sql`p."sex" = ${filters.sex}::"Sex"`] : []), ...(filters.branchId ? [Prisma.sql`p."registeredBranchId" = ${filters.branchId}::uuid`] : []),
    ];
    const found = await getDb().$queryRaw<{ id: string; total: bigint }[]>`
      WITH found AS MATERIALIZED (SELECT p."id" FROM patient p WHERE ${Prisma.join(conditions, " AND ")})
      SELECT f."id", (SELECT count(*) FROM found) AS total FROM found f ORDER BY f."id" DESC LIMIT ${PAGE_SIZE} OFFSET ${skip}`;
    const rows = await getDb().patient.findMany({ where: { id: { in: found.map((r) => r.id) } }, ...newest });
    return { total: Number(found[0]?.total ?? 0), rows };
  }
  const where: Prisma.PatientWhereInput = { AND: [
    patientWhere(access),
    // A merged record is one with a survivor (the database insists), and that column has an index to count by.
    filters.status ? { status: filters.status as "ACTIVE" } : { mergedIntoId: null },
    filters.sex ? { sex: filters.sex as "FEMALE" } : {},
    filters.branchId ? { registeredBranchId: filters.branchId } : {},
    filters.q ? await meant(filters.q) : {},
  ] };
  const [total, rows] = await Promise.all([getDb().patient.count({ where }), getDb().patient.findMany({ where, ...newest, skip, take: PAGE_SIZE })]);
  return { total, rows };
}

/** Branches for the filter: all of them for someone who sees every patient, else those of the patients they see. */
export async function branchesScoped(access: Access) {
  const select = { id: true, name: true, hospital: { select: { name: true } } } as const;
  if (unlimited(access)) return getDb().branch.findMany({ where: { isActive: true, hospital: { isActive: true } }, select });
  const rows = await getDb().patient.groupBy({ by: ["registeredBranchId"], where: patientWhere(access) });
  return getDb().branch.findMany({ where: { id: { in: rows.map((r) => r.registeredBranchId) } }, select });
}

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
  const where = { patientId: { in: ids }, status: "ACTIVE" } as const;
  const orderBy = { createdAt: "asc" } as const;
  const [allergies, conditions] = await Promise.all([
    getDb().patientAllergy.findMany({ where, orderBy, select: { id: true, substance: true, reaction: true, severity: true, verifiedById: true } }),
    getDb().patientCondition.findMany({ where, orderBy, select: { id: true, description: true, kind: true, sinceDate: true, verifiedById: true } }),
  ]);
  return { allergies, conditions };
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
  select: { id: true, name: true, relationship: true, phone: true, isGuardian: true, isEmergency: true, isActive: true, version: true },
  orderBy: [{ isActive: "desc" }, { createdAt: "asc" }],
});

export const identifiers = (ids: string[]) => getDb().patientIdentifier.findMany({
  where: { patientId: { in: ids }, isActive: true }, select: { id: true, type: true, value: true, issuer: true },
});

export const coverages = (ids: string[]) => getDb().patientCoverage.findMany({
  where: { patientId: { in: ids } },
  select: { id: true, payerName: true, tpaName: true, policyNumber: true, memberId: true, relationshipToHolder: true, validFrom: true, validTo: true, letterNumber: true, letterDate: true, employeeName: true, employeeNumber: true, isActive: true },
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
  // "%" lets the index do most of the work. The setting makes it as strict as the test after it, for this transaction.
  await db.$executeRaw`SELECT set_config('pg_trgm.similarity_threshold', '0.5', true)`;
  add(await db.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM patient p
    WHERE ${FULL_NAME} % lower(${input.name}) AND similarity(${FULL_NAME}, lower(${input.name})) >= 0.5
      AND (${born}::date IS NULL OR p."dateOfBirth" IS NULL OR abs(p."dateOfBirth" - ${born}::date) <= 800)
    ORDER BY similarity(${FULL_NAME}, lower(${input.name})) DESC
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
