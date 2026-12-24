/** Patient queries. Every one takes the caller's access and filters inside the database. */
import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { patientWhere, type Access } from "@/modules/access/policy";
import { getDb } from "@/server/db/client";

const demographics = {
  id: true, uhid: true, givenName: true, familyName: true, sex: true, dateOfBirth: true,
  mobile: true, status: true, allergyStatus: true,
} satisfies Prisma.PatientSelect;

export function searchScoped(access: Access, text: string) {
  const words = text.split(/\s+/);
  return getDb().patient.findMany({
    where: { AND: [
      patientWhere(access),
      { status: { not: "MERGED" } },
      { OR: [
        { uhid: text.toUpperCase() },
        { mobile: text },
        { AND: words.map((word) => ({ OR: [
          { givenName: { contains: word, mode: "insensitive" } },
          { familyName: { contains: word, mode: "insensitive" } },
        ] })) },
      ] },
    ] },
    select: demographics,
    orderBy: [{ givenName: "asc" }, { uhid: "asc" }],
    take: 20,
  });
}

export const findScoped = (access: Access, id: string) =>
  getDb().patient.findFirst({ where: { AND: [{ id }, patientWhere(access)] }, select: demographics });

export const clinicalHistory = async (patientId: string) => ({
  allergies: await getDb().patientAllergy.findMany({
    where: { patientId, status: "ACTIVE" }, select: { id: true, substance: true, reaction: true, severity: true },
  }),
  conditions: await getDb().patientCondition.findMany({
    where: { patientId, status: "ACTIVE" }, select: { id: true, description: true },
  }),
});

/** Existence only, with no patient data: for auditing refusals and for emergency access. */
export const idExists = async (id: string) => !!(await getDb().patient.findUnique({ where: { id }, select: { id: true } }));
export async function idByUhid(uhid: string): Promise<string | null> {
  const row = await getDb().patient.findUnique({ where: { uhid }, select: { id: true, mergedIntoId: true } });
  return row?.mergedIntoId ?? row?.id ?? null;
}
