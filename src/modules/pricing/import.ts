/**
 * Loading prices, services, items and doctors' fees from a CSV file. The whole file is checked
 * first; then all of it is saved, or none. A row that is already right counts as unchanged.
 */
import "server-only";

import { BillHeading, DrugSchedule, type ConsultationKind, type Prisma } from "@/generated/prisma/client";
import { parseCsv, toCsv } from "@/lib/csv";
import { Invalid } from "@/modules/access/errors";
import { hospitalsWith, requirePermission, type Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { amountOf } from "@/modules/billing/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

import { startingFrom } from "../settings/from";
import { applyFees, applyPrices, changeableList, FEE_KINDS, percentOf, type FeeChange, type PriceChange } from "./admin";

export const MAX_ROWS = 2000;
export const MAX_BYTES = 700_000;

/** For each file: its columns, those that must be filled in, and one example row for the template. */
export const IMPORTS = {
  prices: {
    label: "Prices", needsList: true, required: ["code", "amount"],
    columns: { code: "LAB-CBC", amount: "300", branch_code: "" },
    help: "code is a service or package code. Leave branch_code empty for the whole hospital's price.",
  },
  fees: {
    label: "Doctors' fees", needsList: true, required: ["employee_id", "branch_code", "kind", "amount"],
    columns: { employee_id: "DOC-001", branch_code: "MAIN", kind: "FIRST", amount: "500", share_percent: "50" },
    help: `kind is one of ${FEE_KINDS.join(", ")}.`,
  },
  services: {
    label: "Services", needsList: false, required: ["code", "name", "module", "category"],
    columns: { code: "LAB-NEW", name: "New test (example)", module: "laboratory", category: "LAB_TEST", bill_heading: "INVESTIGATION", tax_percent: "0", minutes: "120" },
    help: "module is the module's code, such as laboratory or radiology. A code already on the list is changed.",
  },
  items: {
    label: "Items and medicines", needsList: false, required: ["code", "name", "unit"],
    columns: {
      code: "MED-NEW", name: "New medicine 10 mg (example)", generic_name: "example", category: "Medicines", form: "Tablet", strength: "10 mg", unit: "tablet", pack_size: "10",
      hsn: "", tax_percent: "5", minimum_quantity: "50", manufacturer: "", schedule: "NONE", is_medicine: "yes", has_expiry: "yes",
    },
    help: "schedule is NONE, H, H1 or X. Columns left out of the file keep what the item has. A code already on the list is changed.",
  },
} as const;
export type ImportKind = keyof typeof IMPORTS;
export const importKind = (value: string): ImportKind | null => (Object.hasOwn(IMPORTS, value) ? (value as ImportKind) : null);
export const importTemplate = (kind: ImportKind) => toCsv([Object.keys(IMPORTS[kind].columns), Object.values(IMPORTS[kind].columns)]);

export interface ImportProblem {
  line: number;
  message: string;
}
export interface ImportResult {
  rows: number;
  problems: ImportProblem[];
  /** Set once everything is saved. */
  saved?: number;
}

interface Row {
  line: number;
  get: (column: string) => string;
  has: (column: string) => boolean;
}

export function readRows(kind: ImportKind, text: string): { rows: Row[]; problems: ImportProblem[] } {
  const [head, ...body] = parseCsv(text);
  if (!head) return { rows: [], problems: [{ line: 1, message: "The file is empty." }] };
  const names = head.cells.map((c) => c.toLowerCase().replace(/\s+/g, "_"));
  const known = Object.keys(IMPORTS[kind].columns);
  const problems = [
    ...IMPORTS[kind].required.filter((c) => !names.includes(c)).map((c) => ({ line: head.line, message: `The column ${c} is missing.` })),
    ...names.filter((n) => n && !known.includes(n)).map((n) => ({ line: head.line, message: `There is no column called ${n.slice(0, 40)}.` })),
    ...names.filter((n, i) => n && names.indexOf(n) !== i).map((n) => ({ line: head.line, message: `The column ${n.slice(0, 40)} is there twice.` })),
  ];
  if (body.length > MAX_ROWS) problems.push({ line: head.line, message: `Up to ${MAX_ROWS} rows at a time. This file has ${body.length}.` });
  if (!body.length) problems.push({ line: head.line, message: "There are no rows under the headings." });
  if (problems.length) return { rows: [], problems };
  const rows = body.map(({ line, cells }): Row => ({ line, get: (c) => cells[names.indexOf(c)] ?? "", has: (c) => names.includes(c) }));
  return { rows, problems: rows.flatMap((r) => IMPORTS[kind].required.filter((c) => !r.get(c)).map((c) => ({ line: r.line, message: `${c} is empty.` }))) };
}

/** Collects what is wrong with each row instead of stopping at the first. */
function eachRow<T>(rows: Row[], problems: ImportProblem[], keyOf: (row: Row) => string, read: (row: Row) => T): T[] {
  const seen = new Map<string, number>();
  return rows.flatMap((row) => {
    try {
      const key = keyOf(row).toUpperCase();
      const first = seen.get(key);
      if (first) throw new Invalid(`The same as line ${first}.`);
      seen.set(key, row.line);
      return [read(row)];
    } catch (error) {
      if (!(error instanceof Invalid)) throw error;
      problems.push({ line: row.line, message: error.message });
      return [];
    }
  });
}

type Save = (tx: Prisma.TransactionClient) => Promise<number>;

export async function runImport(actor: Actor, kindText: string, text: string, options: { listId: string; from: string; save: boolean }): Promise<ImportResult> {
  const kind = importKind(kindText);
  if (!kind) throw new Invalid("Choose what the file holds.");
  // The permission comes before anything in the file is compared with the lists.
  const place = IMPORTS[kind].needsList ? await changeableList(actor, options.listId) : null;
  if (!place) await requirePermission(actor, "catalogue", "create", {});
  if (text.length > MAX_BYTES) throw new Invalid("The file is too large. Split it.");
  const from = place ? startingFrom(options.from, place.hospital.timezone) : undefined;
  const { rows, problems } = readRows(kind, text);
  const good = rows.filter((r) => !problems.some((p) => p.line === r.line));
  const save: Save = kind === "prices" ? await prices(actor, place!, good, problems, from) : kind === "fees" ? await fees(actor, place!, good, problems, from)
    : kind === "services" ? await services(actor, good, problems) : await items(actor, good, problems);
  problems.sort((a, b) => a.line - b.line);
  if (problems.length || !options.save) return { rows: rows.length, problems };
  const saved = await getDb().$transaction(async (tx) => {
    const count = await save(tx);
    await recordAudit({
      action: `import.${kind}`, outcome: "SUCCESS", entityType: place ? "price_list" : kind === "services" ? "service" : "item", entityId: place?.list.id ?? null,
      actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, metadata: { rows: rows.length, saved: count, later: !!from },
    }, tx);
    return count;
  }, { maxWait: 10_000, timeout: 60_000 });
  return { rows: rows.length, problems, saved };
}

type Place = Awaited<ReturnType<typeof changeableList>>;
const codes = (rows: Row[], column = "code") => rows.map((r) => r.get(column).toUpperCase());

/** The hospital's branches the file may name, by code. */
const branchId = (place: Place, value: string) => {
  const branch = place.hospital.branches.find((b) => b.code === value.toUpperCase());
  if (!branch) throw new Invalid(`${place.hospital.name} has no branch with the code ${value.slice(0, 20)}.`);
  return branch.id;
};

async function prices(actor: Actor, place: Place, rows: Row[], problems: ImportProblem[], from?: Date): Promise<Save> {
  const [serviceRows, packageRows] = await Promise.all([
    getDb().service.findMany({ where: { code: { in: codes(rows) } }, select: { id: true, code: true } }),
    getDb().package.findMany({ where: { hospitalId: place.hospital.id, code: { in: codes(rows) } }, select: { id: true, code: true } }),
  ]);
  const changes = eachRow(rows, problems, (r) => `${r.get("code")}:${r.get("branch_code")}`, (r): PriceChange => {
    const wanted = r.get("code").toUpperCase();
    const service = serviceRows.find((s) => s.code === wanted), pack = packageRows.find((p) => p.code === wanted);
    if (!service && !pack) throw new Invalid(`No service or package has the code ${wanted.slice(0, 20)}.`);
    return { serviceId: service?.id, packageId: service ? undefined : pack?.id, branchId: r.get("branch_code") ? branchId(place, r.get("branch_code")) : null, amount: amountOf(r.get("amount"), "amount") };
  });
  return (tx) => applyPrices(tx, actor.userId, place.list.id, changes, from);
}

async function fees(actor: Actor, place: Place, rows: Row[], problems: ImportProblem[], from?: Date): Promise<Save> {
  const doctors = await getDb().userRole.findMany({
    where: { revokedAt: null, role: { code: "DOCTOR" }, branch: { hospitalId: place.hospital.id }, user: { status: "ACTIVE", username: { in: rows.map((r) => r.get("employee_id").toLowerCase()) } } },
    select: { branchId: true, user: { select: { id: true, username: true } } },
  });
  const changes = eachRow(rows, problems, (r) => `${r.get("employee_id")}:${r.get("branch_code")}:${r.get("kind")}`, (r): FeeChange & { branchId: string } => {
    const branch = branchId(place, r.get("branch_code"));
    const doctor = doctors.find((d) => d.branchId === branch && d.user.username === r.get("employee_id").toLowerCase());
    if (!doctor) throw new Invalid(`No doctor with the employee ID ${r.get("employee_id").slice(0, 40)} works at that branch.`);
    const kind: ConsultationKind | undefined = FEE_KINDS.find((k) => k === r.get("kind").toUpperCase().replace(/[\s-]/g, "_"));
    if (!kind) throw new Invalid(`kind must be one of ${FEE_KINDS.join(", ")}.`);
    return { doctorId: doctor.user.id, branchId: branch, kind, amount: amountOf(r.get("amount"), "amount"), sharePercent: percentOf(r.get("share_percent"), "share_percent") };
  });
  return async (tx) => {
    let saved = 0;
    for (const [branch, own] of Map.groupBy(changes, (c) => c.branchId)) {
      saved += await applyFees(tx, actor.userId, place.list.id, branch, own.map((c) => ({ doctorId: c.doctorId, kind: c.kind, amount: c.amount, sharePercent: c.sharePercent })), from);
    }
    return saved;
  };
}

const CODE = /^[A-Z0-9][A-Z0-9_-]{0,19}$/;
const codeOf = (r: Row, column = "code") => {
  const value = r.get(column).toUpperCase();
  if (!CODE.test(value)) throw new Invalid(`${column}: up to 20 letters, digits, - or _.`);
  return value;
};
const wordsOf = (r: Row, column: string, max = 120) => {
  if (r.get(column).length > max) throw new Invalid(`${column}: up to ${max} characters.`);
  return r.get(column);
};
const oneOf = <T extends string>(r: Row, column: string, values: readonly T[]): T => {
  const found = values.find((v) => v === r.get(column).toUpperCase().replace(/[\s-]/g, "_"));
  if (!found) throw new Invalid(`${column} must be one of ${values.join(", ")}.`);
  return found;
};
const wholeOf = (r: Row, column: string) => {
  const n = Number(r.get(column));
  if (!Number.isInteger(n) || n < 1 || n > 1_000_000) throw new Invalid(`${column} must be a whole number of 1 or more.`);
  return n;
};
const yesNo = (r: Row, column: string) => oneOf(r, column, ["YES", "NO"] as const) === "YES";

/** True when an existing row already holds every value given. */
const already = (row: object, data: object) => Object.entries(data).every(([key, value]) => {
  if (value === undefined) return true;
  const held = (row as Record<string, unknown>)[key];
  return String(held ?? "") === String(value ?? "");
});

async function services(actor: Actor, rows: Row[], problems: ImportProblem[]): Promise<Save> {
  const [modules, existing] = await Promise.all([
    getDb().module.findMany({ select: { id: true, code: true } }), getDb().service.findMany({ where: { code: { in: codes(rows) } } }),
  ]);
  const list = eachRow(rows, problems, (r) => r.get("code"), (r) => {
    const found = modules.find((m) => m.code === r.get("module").toLowerCase());
    if (!found) throw new Invalid(`There is no module with the code ${r.get("module").slice(0, 40)}.`);
    return { code: codeOf(r), data: {
      name: wordsOf(r, "name"), moduleId: found.id, category: codeOf(r, "category"),
      ...(r.get("bill_heading") ? { billHeading: oneOf(r, "bill_heading", Object.values(BillHeading)) } : {}),
      ...(r.get("tax_percent") ? { taxPercent: percentOf(r.get("tax_percent"), "tax_percent") } : {}),
      ...(r.get("minutes") ? { defaultTurnaroundMinutes: wholeOf(r, "minutes") } : {}),
    } };
  });
  return async (tx) => {
    await lock(tx, "import:services");
    const added = list.filter((s) => !existing.some((e) => e.code === s.code));
    if (added.length) await tx.service.createMany({ data: added.map((s) => ({ code: s.code, ...s.data, createdById: actor.userId })) });
    const changed = list.filter((s) => existing.some((e) => e.code === s.code && !already(e, s.data)));
    for (const s of changed) await tx.service.update({ where: { code: s.code }, data: { ...s.data, version: { increment: 1 }, updatedById: actor.userId } });
    return added.length + changed.length;
  };
}

async function items(actor: Actor, rows: Row[], problems: ImportProblem[]): Promise<Save> {
  const [existing, categories] = await Promise.all([getDb().item.findMany({ where: { code: { in: codes(rows) } } }), getDb().itemCategory.findMany({ select: { id: true, name: true } })]);
  const optional = (r: Row, column: string, max?: number) => (r.has(column) ? wordsOf(r, column, max) || null : undefined);
  const list = eachRow(rows, problems, (r) => r.get("code"), (r) => ({
    code: codeOf(r), category: wordsOf(r, "category", 60),
    // A column that is absent, or a number left empty, keeps what the item has.
    data: {
      name: wordsOf(r, "name"), unit: wordsOf(r, "unit", 30), genericName: r.has("generic_name") ? wordsOf(r, "generic_name").toLowerCase() || null : undefined,
      form: optional(r, "form", 60), strength: optional(r, "strength", 60), hsn: optional(r, "hsn", 20), manufacturer: optional(r, "manufacturer"),
      packSize: r.get("pack_size") ? wholeOf(r, "pack_size") : undefined,
      taxPercent: r.get("tax_percent") ? percentOf(r.get("tax_percent"), "tax_percent") : undefined,
      minimumQuantity: r.get("minimum_quantity") ? amountOf(r.get("minimum_quantity"), "minimum_quantity") : undefined,
      schedule: r.get("schedule") ? oneOf(r, "schedule", Object.values(DrugSchedule)) : undefined,
      isMedicine: r.get("is_medicine") ? yesNo(r, "is_medicine") : undefined, hasExpiry: r.get("has_expiry") ? yesNo(r, "has_expiry") : undefined,
    },
  }));
  return async (tx) => {
    await lock(tx, "import:items");
    const known = new Map(categories.map((c) => [c.name.toLowerCase(), c.id]));
    for (const name of new Set(list.map((i) => i.category).filter(Boolean))) {
      if (!known.has(name.toLowerCase())) known.set(name.toLowerCase(), (await tx.itemCategory.create({ data: { name, createdById: actor.userId } })).id);
    }
    let saved = 0;
    const added: Prisma.ItemCreateManyInput[] = [];
    for (const { code, category, data: typed } of list) {
      const data = { ...typed, categoryId: known.get(category.toLowerCase()) };
      const row = existing.find((e) => e.code === code);
      if (!row) added.push({ code, ...data, createdById: actor.userId });
      else if (!already(row, data)) {
        await tx.item.update({ where: { code }, data: { ...data, version: { increment: 1 }, updatedById: actor.userId } });
        saved++;
      }
    }
    if (added.length) await tx.item.createMany({ data: added });
    return saved + added.length;
  };
}

/** The lists a person may import into, for the form. */
export async function importChoices(actor: Actor) {
  const hospitals = await hospitalsWith(actor, "price", "update");
  const lists = await getDb().priceList.findMany({ where: { hospitalId: { in: hospitals.map((h) => h.id) }, isActive: true }, select: { id: true, name: true, hospitalId: true }, orderBy: [{ isStandard: "desc" }, { name: "asc" }] });
  return lists.map((l) => ({ id: l.id, name: `${hospitals.find((h) => h.id === l.hospitalId)!.name}: ${l.name}` }));
}
