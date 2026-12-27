/**
 * What a laboratory test needs and reports: its sample, its lines and their normal ranges. Like the
 * services they belong to, these are shared by the installation, so only installation-wide roles
 * change them. Signed reports keep the ranges they were made with.
 */
import "server-only";

import type { ParameterKind, Sex } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { authorize, requirePermission, type Actor } from "@/modules/access/service";
import { auditedChange } from "@/modules/audit/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

import { ageInDays, MAX_AGE_DAYS } from "./ages";

export const LINE_KINDS: Record<ParameterKind, string> = { NUMBER: "Number", TEXT: "Words", CHOICE: "Choice from a list" };
const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
const short = (value: string, max = 200) => value.trim().slice(0, max) || null;
const laboratory = { module: { code: "laboratory" } };

export async function listTests(actor: Actor, q = "") {
  await authorize(actor, "catalogue", "create");
  const has = { contains: q.trim().slice(0, 80), mode: "insensitive" as const };
  return getDb().service.findMany({
    where: { ...laboratory, OR: [{ name: has }, { code: has }] }, orderBy: { code: "asc" }, take: 100,
    select: { id: true, code: true, name: true, isActive: true, labTestSetup: { select: { sampleType: true } }, _count: { select: { testParameters: { where: { isActive: true } } } } },
  });
}

export async function getTest(actor: Actor, id: string) {
  await authorize(actor, "catalogue", "create");
  return uuid(id) ? getDb().service.findFirst({
    where: { id, ...laboratory },
    select: {
      id: true, code: true, name: true, labTestSetup: true,
      testParameters: { orderBy: [{ isActive: "desc" }, { rank: "asc" }, { name: "asc" }], include: { referenceRanges: { where: { isActive: true }, orderBy: [{ sex: "asc" }, { ageFromDays: "asc" }] } } },
    },
  }) : null;
}

async function writableTest(actor: Actor, serviceId: string) {
  await requirePermission(actor, "catalogue", "update", {});
  if (!uuid(serviceId) || !(await getDb().service.count({ where: { id: serviceId, ...laboratory } }))) throw new Invalid("No such laboratory test.");
}

export async function saveTestSetup(actor: Actor, serviceId: string, input: Record<"sampleType" | "container" | "volume" | "instructions" | "outsideLab", string>) {
  await writableTest(actor, serviceId);
  const data = {
    sampleType: text(input.sampleType, "Sample", 60), container: short(input.container, 60), volume: short(input.volume, 60),
    instructions: short(input.instructions), outsideLab: short(input.outsideLab, 120),
  };
  return auditedChange(actor, { action: "lab_test.updated", entityType: "service", fields: Object.keys(data) }, async (tx) => {
    await tx.labTestSetup.upsert({ where: { serviceId }, update: { ...data, version: { increment: 1 }, updatedById: actor.userId }, create: { ...data, serviceId, createdById: actor.userId } });
    return { id: serviceId };
  });
}

export interface LineInput {
  name: string;
  unit: string;
  kind: string;
  choices: string;
  secondUnit: string;
  secondFactor: string;
  rank: string;
}

function lineData(input: LineInput) {
  const kind = (Object.keys(LINE_KINDS) as ParameterKind[]).find((k) => k === input.kind);
  if (!kind) throw new Invalid("Choose what kind of result it is.");
  const choices = kind === "CHOICE" ? [...new Set(input.choices.split(/\r?\n/).map((c) => c.trim().slice(0, 60)).filter(Boolean))].slice(0, 30) : [];
  if (kind === "CHOICE" && choices.length < 2) throw new Invalid("Enter two or more choices, one on each line.");
  const secondUnit = kind === "NUMBER" ? short(input.secondUnit, 30) : null;
  const secondFactor = secondUnit ? Number(input.secondFactor) : null;
  if (secondFactor !== null && !(secondFactor > 0 && secondFactor < 10_000_000)) throw new Invalid("A second unit needs the number to multiply by.");
  const rank = Number(input.rank || "1");
  if (!Number.isInteger(rank) || rank < 1 || rank > 999) throw new Invalid("Order must be a whole number from 1 to 999.");
  return { name: text(input.name, "Name"), unit: short(input.unit, 30), kind, choices, secondUnit, secondFactor, rank };
}

export async function addTestLine(actor: Actor, serviceId: string, input: LineInput) {
  await writableTest(actor, serviceId);
  const data = { ...lineData(input), serviceId, createdById: actor.userId };
  return auditedChange(actor, { action: "lab_line.created", entityType: "test_parameter" }, (tx) => tx.testParameter.create({ data }));
}

async function writableLine(actor: Actor, id: string) {
  const row = uuid(id) ? await getDb().testParameter.findUnique({ where: { id } }) : null;
  if (!row) throw new Invalid("No such line.");
  await writableTest(actor, row.serviceId);
  return row;
}

export async function updateTestLine(actor: Actor, id: string, input: LineInput & { isActive: boolean; version: number }) {
  await writableLine(actor, id);
  const data = { ...lineData(input), isActive: input.isActive, version: { increment: 1 }, updatedById: actor.userId };
  return auditedChange(actor, { action: "lab_line.updated", entityType: "test_parameter", fields: Object.keys(data) }, async (tx) => {
    const { count } = await tx.testParameter.updateMany({ where: { id, version: input.version }, data });
    if (!count) throw new Invalid("Someone else changed this line. Reload and try again.");
    return { id };
  });
}

export interface RangeInput {
  sex: string;
  from: string;
  fromUnit: string;
  to: string;
  toUnit: string;
  low: string;
  high: string;
  criticalLow: string;
  criticalHigh: string;
  textValue: string;
}

/** A range is never edited: the wrong one is switched off and the right one added. */
export async function addRange(actor: Actor, parameterId: string, input: RangeInput) {
  const line = await writableLine(actor, parameterId);
  const sex: Sex | null = input.sex === "MALE" || input.sex === "FEMALE" ? input.sex : null;
  const ageFromDays = input.from.trim() ? ageInDays(input.from, input.fromUnit) : 0;
  const end = input.to.trim() ? ageInDays(input.to, input.toUnit) : MAX_AGE_DAYS + 1;
  if (ageFromDays === null || end === null || end <= ageFromDays) throw new Invalid("The second age must be more than the first.");
  const ageToDays = Math.min(end - 1, MAX_AGE_DAYS);
  const number = (value: string, label: string) => {
    if (!value.trim()) return null;
    const n = Number(value);
    if (!Number.isFinite(n) || Math.abs(n) >= 1e9) throw new Invalid(`${label} must be a number.`);
    return n;
  };
  const numbers = line.kind === "NUMBER" ? {
    criticalLow: number(input.criticalLow, "Dangerously low"), low: number(input.low, "Lowest normal"), high: number(input.high, "Highest normal"), criticalHigh: number(input.criticalHigh, "Dangerously high"),
  } : { criticalLow: null, low: null, high: null, criticalHigh: null };
  const given = Object.values(numbers).filter((n) => n !== null);
  const textValue = short(input.textValue);
  if (line.kind === "NUMBER" ? !given.length : !textValue) throw new Invalid(line.kind === "NUMBER" ? "Enter at least one number." : "Enter the normal result.");
  if (given.some((n, i) => i > 0 && n < given[i - 1])) throw new Invalid("The numbers must go up: dangerously low, lowest normal, highest normal, dangerously high.");
  if (line.kind === "CHOICE" && !line.choices.includes(textValue!)) throw new Invalid("The normal result must be one of the line's choices.");
  return auditedChange(actor, { action: "lab_range.created", entityType: "reference_range" }, async (tx) => {
    await lock(tx, `ranges:${parameterId}`);
    if (await tx.referenceRange.count({ where: { parameterId, isActive: true, sex, ageFromDays: { lte: ageToDays }, ageToDays: { gte: ageFromDays } } })) {
      throw new Invalid("Another range already covers some of those ages. Switch it off first.");
    }
    return tx.referenceRange.create({ data: { parameterId, sex, ageFromDays, ageToDays, ...numbers, textValue, createdById: actor.userId } });
  });
}

export async function endRange(actor: Actor, id: string) {
  const row = uuid(id) ? await getDb().referenceRange.findUnique({ where: { id }, select: { parameterId: true } }) : null;
  if (!row) throw new Invalid("No such range.");
  await writableLine(actor, row.parameterId);
  return auditedChange(actor, { action: "lab_range.ended", entityType: "reference_range" }, (tx) => tx.referenceRange.update({ where: { id }, data: { isActive: false } }));
}
