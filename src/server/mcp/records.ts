/**
 * Direct reading and editing of records, for a Super Admin only: "find anything, fix anything" where no action
 * does it. It skips the application's business rules, so actions come first. Records are never deleted.
 */
import "server-only";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { recordAudit } from "@/modules/audit/service";
import { getDb } from "@/server/db/client";

/** Sessions, passwords and second-step secrets. */
const NEVER_READ = new Set(["Session", "Account", "Verification", "TwoFactor", "Passkey"]);
/** Also: who may do what (changed only through the users actions) and the histories the database itself protects. */
const NEVER_WRITE = new Set([
  ...NEVER_READ, "User", "Role", "Permission", "RolePermission", "UserRole", "UserDepartment",
  "AuditLog", "PatientHistory", "PatientConsent", "WorkItemEvent",
]);
const SECRET = /password|secret|token|backupCodes|publicKey|credential/i;

interface Field { type: string; list: boolean }
export interface Model { name: string; text: string; fields: Map<string, Field> }

let cache: Map<string, Model> | undefined;

export function models(): Map<string, Model> {
  if (cache) return cache;
  const found = new Map<string, Model>();
  const folder = path.join(process.cwd(), "prisma", "schema");
  for (const file of readdirSync(folder).filter((f) => f.endsWith(".prisma"))) {
    for (const match of readFileSync(path.join(folder, file), "utf8").matchAll(/^model (\w+) \{\n([\s\S]*?)^\}/gm)) {
      const fields = new Map<string, Field>();
      for (const line of match[2]!.split("\n")) {
        const field = /^\s+(\w+)\s+(\w+)(\[\])?/.exec(line);
        if (field) fields.set(field[1]!, { type: field[2]!, list: !!field[3] });
      }
      found.set(match[1]!, { name: match[1]!, text: match[0], fields });
    }
  }
  cache = found;
  return found;
}

export const readable = () => [...models().keys()].filter((n) => !NEVER_READ.has(n)).sort();

function modelOf(name: string, write: boolean): Model {
  const model = models().get(name);
  if (!model) throw new Error(`There is no record type called ${name}.`);
  if ((write ? NEVER_WRITE : NEVER_READ).has(name)) throw new Error(`${name} cannot be ${write ? "edited" : "read"} from here.`);
  return model;
}

/** Relation names that lead to tables holding secrets. */
const hiddenRelations = () =>
  new Set([...models().values()].flatMap((m) => [...m.fields].filter(([, f]) => NEVER_READ.has(f.type)).map(([name]) => name)));

/** A filter or selection must not reach a secret, even to test its value. */
export function assertNoSecrets(value: unknown, hidden = hiddenRelations()): void {
  if (Array.isArray(value)) return value.forEach((v) => assertNoSecrets(v, hidden));
  if (!value || typeof value !== "object") return;
  for (const [key, inner] of Object.entries(value)) {
    if (SECRET.test(key) || hidden.has(key)) throw new Error(`"${key}" cannot be used from here.`);
    assertNoSecrets(inner, hidden);
  }
}

export function clean(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(clean);
  if (value instanceof Uint8Array) return `[${value.length} bytes]`;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SECRET.test(k) && v ? "[hidden]" : clean(v)]));
  }
  return value;
}

/** Plain values only, so an edit cannot reach into other tables; dates are given as ISO text. */
export function plainData(model: Model, data: Record<string, unknown>): Record<string, unknown> {
  const plain = (v: unknown) => v === null || ["string", "number", "boolean"].includes(typeof v);
  return Object.fromEntries(Object.entries(data).map(([key, value]) => {
    const field = model.fields.get(key);
    if (!field || SECRET.test(key) || models().has(field.type)) throw new Error(`"${key}" is not a field of ${model.name} that can be set.`);
    if (field.type !== "Json" && !plain(value) && !(field.list && Array.isArray(value) && value.every(plain))) {
      throw new Error(`"${key}" takes a plain value.`);
    }
    if (field.type === "DateTime" && typeof value === "string") return [key, new Date(value)];
    return [key, value];
  }));
}

/* eslint-disable @typescript-eslint/no-explicit-any -- one table chosen by name at run time */
const table = (db: any, model: string) => db[model[0]!.toLowerCase() + model.slice(1)];

export async function findRecords(
  actorId: string,
  input: { model: string; where?: object; include?: object; select?: object; orderBy?: object; take?: number; skip?: number },
) {
  const model = modelOf(input.model, false);
  const { where, include, select, orderBy } = input;
  assertNoSecrets([where, include, select, orderBy]);
  const delegate = table(getDb(), model.name);
  const [rows, total] = await Promise.all([
    delegate.findMany({ where, include, select, orderBy, take: Math.min(input.take ?? 25, 200), skip: input.skip ?? 0 }),
    delegate.count({ where }),
  ]);
  await recordAudit({ action: "mcp.records_read", outcome: "SUCCESS", entityType: model.name, actorId, metadata: { rows: rows.length } });
  return { total, rows: clean(rows) };
}

export async function editRecord(
  by: { userId: string; sessionId: string },
  input: { model: string; id?: string; data: Record<string, unknown> },
) {
  const model = modelOf(input.model, true);
  const data = plainData(model, input.data);
  return getDb().$transaction(async (tx) => {
    const delegate = table(tx, model.name);
    const row = input.id ? await delegate.update({ where: { id: input.id }, data }) : await delegate.create({ data });
    await recordAudit({
      action: input.id ? "mcp.record_updated" : "mcp.record_created", outcome: "SUCCESS", entityType: model.name,
      entityId: typeof row.id === "string" ? row.id : null, actorId: by.userId, sessionId: by.sessionId,
      metadata: { fields: Object.keys(data) },
    }, tx);
    return clean(row);
  });
}
