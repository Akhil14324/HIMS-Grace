/** Wording a hospital prepares: report templates, and the lines above and below printed papers. */
import "server-only";

import type { RecordType } from "@/generated/prisma/client";
import { Invalid, text } from "@/modules/access/errors";
import { requireHospital, type Actor } from "@/modules/access/service";
import { auditedChange } from "@/modules/audit/service";
import { keepImage, readImage } from "@/modules/images/service";
import { PRINT_KINDS, type PrintKind } from "@/modules/printing/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

const uuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);

// ───── Report templates ─────

/** The parts of each report a template may fill in: key in the report's content, and its label. */
export const TEMPLATE_PARTS = {
  RADIOLOGY_REPORT: { label: "Radiology report", parts: { history: "History", technique: "Technique", findings: "Findings", impression: "Impression" } },
  LAB_REPORT: { label: "Laboratory report", parts: { comment: "Comment" } },
  DISCHARGE_SUMMARY: { label: "Discharge summary", parts: { course: "Course in hospital", advice: "Advice" } },
} as const satisfies Partial<Record<RecordType, { label: string; parts: Record<string, string> }>>;
export type TemplateType = keyof typeof TEMPLATE_PARTS;
export const templateType = (value: string): TemplateType | null => (Object.hasOwn(TEMPLATE_PARTS, value) ? (value as TemplateType) : null);

/** The wording a new report starts with: the one for its service, else the hospital's first by name. */
export async function startingText(type: TemplateType, hospitalId: string, serviceId?: string): Promise<Record<string, string>> {
  const rows = await getDb().reportTemplate.findMany({
    where: { hospitalId, type, isActive: true, OR: [{ serviceId: null }, ...(serviceId ? [{ serviceId }] : [])] }, orderBy: { name: "asc" }, select: { serviceId: true, content: true },
  });
  return ((rows.find((r) => r.serviceId) ?? rows[0])?.content ?? {}) as Record<string, string>;
}

export async function listReportTemplates(actor: Actor, hospitalId: string) {
  await requireHospital(actor, "setting", "read", hospitalId);
  return getDb().reportTemplate.findMany({
    where: { hospitalId }, include: { service: { select: { code: true, name: true } } }, orderBy: [{ isActive: "desc" }, { type: "asc" }, { name: "asc" }], take: 300,
  });
}

export interface TemplateInput {
  name: string;
  serviceCode: string;
  content: Record<string, string>;
}

async function templateData(type: TemplateType, input: TemplateInput) {
  const wanted = input.serviceCode.trim().toUpperCase();
  const service = wanted ? await getDb().service.findUnique({ where: { code: wanted }, select: { id: true } }) : null;
  if (wanted && !service) throw new Invalid("No service has that code.");
  const content = Object.fromEntries(Object.keys(TEMPLATE_PARTS[type].parts).map((part) => [part, (input.content[part] ?? "").trim().slice(0, 5000)]));
  if (!Object.values(content).some(Boolean)) throw new Invalid("Write at least one part.");
  return { name: text(input.name, "Name"), serviceId: service?.id ?? null, content };
}

export async function createReportTemplate(actor: Actor, hospitalId: string, typeText: string, input: TemplateInput) {
  await requireHospital(actor, "setting", "create", hospitalId);
  const type = templateType(typeText);
  if (!type) throw new Invalid("Choose a kind of report.");
  const data = { ...await templateData(type, input), type, hospitalId, createdById: actor.userId };
  return auditedChange(actor, { action: "report_template.created", entityType: "report_template" }, (tx) => tx.reportTemplate.create({ data }));
}

export async function updateReportTemplate(actor: Actor, id: string, input: TemplateInput & { isActive: boolean; version: number }) {
  const row = uuid(id) ? await getDb().reportTemplate.findUnique({ where: { id }, select: { hospitalId: true, type: true } }) : null;
  const type = row && templateType(row.type);
  if (!type) throw new Invalid("No such template.");
  await requireHospital(actor, "setting", "update", row.hospitalId);
  const data = { ...await templateData(type, input), isActive: input.isActive, version: { increment: 1 }, updatedById: actor.userId };
  return auditedChange(actor, { action: "report_template.updated", entityType: "report_template" }, async (tx) => {
    const { count } = await tx.reportTemplate.updateMany({ where: { id, version: input.version }, data });
    if (!count) throw new Invalid("Someone else changed this template. Reload and try again.");
    return { id };
  });
}

// ───── Printed papers ─────

const layoutOf = (layout: unknown) => {
  const { header, footer } = (layout ?? {}) as { header?: string; footer?: string };
  return { header: header ?? "", footer: footer ?? "" };
};

/** For each kind of paper, its versions with the newest first. The newest is the one printed. */
export async function listPrintTemplates(actor: Actor, hospitalId: string) {
  await requireHospital(actor, "setting", "read", hospitalId);
  const rows = await getDb().printTemplate.findMany({ where: { hospitalId, isActive: true }, orderBy: { version: "desc" }, take: 1000 });
  return (Object.keys(PRINT_KINDS) as PrintKind[]).map((kind) => ({
    kind, label: PRINT_KINDS[kind], versions: rows.filter((r) => r.kind === kind).map((r) => ({ id: r.id, version: r.version, createdAt: r.createdAt, ...layoutOf(r.layout) })),
  }));
}

/** Saves the next version. Earlier ones stay, because papers printed with them point to them. */
export async function savePrintTemplate(actor: Actor, hospitalId: string, kindText: string, input: { header: string; footer: string }) {
  await requireHospital(actor, "setting", "update", hospitalId);
  if (!Object.hasOwn(PRINT_KINDS, kindText)) throw new Invalid("Choose a kind of paper.");
  const layout = { header: input.header.trim().slice(0, 1000), footer: input.footer.trim().slice(0, 1000) };
  return auditedChange(actor, { action: "print_template.saved", entityType: "print_template", fields: [kindText] }, async (tx) => {
    await lock(tx, `print-template:${hospitalId}:${kindText}`);
    const last = await tx.printTemplate.findFirst({ where: { hospitalId, kind: kindText }, orderBy: { version: "desc" } });
    const before = layoutOf(last?.layout);
    if (before.header === layout.header && before.footer === layout.footer) throw new Invalid("Nothing was changed.");
    return tx.printTemplate.create({ data: { hospitalId, kind: kindText, version: (last?.version ?? 0) + 1, layout, createdById: actor.userId } });
  });
}

// ───── Logo ─────

export async function setLogo(actor: Actor, hospitalId: string, file: unknown) {
  await requireHospital(actor, "setting", "update", hospitalId);
  const image = await readImage(file, "LOGO");
  await getDb().$transaction((tx) => keepImage(tx, actor, "LOGO", { hospitalId }, image));
}
