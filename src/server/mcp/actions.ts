/**
 * The application's own server actions, offered to a connected AI app. Each runs exactly as when a screen submits
 * it: same permission checks, same rules, same audit entries.
 */
import "server-only";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

/** Every module with actions except identity: signing in and passwords stay in the application. */
const MODULES = {
  appointments: () => import("@/modules/appointments/actions"),
  billing: () => import("@/modules/billing/actions"),
  catalogue: () => import("@/modules/catalogue/actions"),
  consultation: () => import("@/modules/consultation/actions"),
  discharge: () => import("@/modules/discharge/actions"),
  "emergency-access": () => import("@/modules/emergency-access/actions"),
  inpatient: () => import("@/modules/inpatient/actions"),
  laboratory: () => import("@/modules/laboratory/actions"),
  nursing: () => import("@/modules/nursing/actions"),
  organization: () => import("@/modules/organization/actions"),
  patients: () => import("@/modules/patients/actions"),
  pharmacy: () => import("@/modules/pharmacy/actions"),
  prescribing: () => import("@/modules/prescribing/actions"),
  pricing: () => import("@/modules/pricing/actions"),
  queue: () => import("@/modules/queue/actions"),
  radiology: () => import("@/modules/radiology/actions"),
  referrals: () => import("@/modules/referrals/actions"),
  settings: () => import("@/modules/settings/actions"),
  stores: () => import("@/modules/stores/actions"),
  theatre: () => import("@/modules/theatre/actions"),
  users: () => import("@/modules/users/actions"),
  vitals: () => import("@/modules/vitals/actions"),
  work: () => import("@/modules/work/actions"),
} as const;
export type ModuleName = keyof typeof MODULES;
export const moduleNames = Object.keys(MODULES) as ModuleName[];

/**
 * Left to the person in the application: making accounts and passwords, the second sign-in step, their signature,
 * and signing a lab result or a Form F declaration.
 */
export const HELD_BACK = new Set([
  "users.createUser", "users.resetPassword", "users.setTemporaryPassword", "users.resetSecondStep", "users.setSignature",
  "laboratory.sign", "radiology.signFormF",
]);

/** Actions that only look something up, so a read-only connection may run them. */
export const READS = new Set([
  "billing.quote", "billing.search", "billing.findServices", "consultation.findCodes", "consultation.openEarlier",
  "laboratory.findOrders", "patients.findPatients", "patients.browsePatients", "pharmacy.search", "pharmacy.itemForSale",
  "prescribing.findMedicines", "prescribing.checkLines", "radiology.findOrders", "stores.findItems", "stores.findBatches",
  "vitals.earlierVitals", "work.findTests",
]);

export interface ActionInfo {
  name: string;
  module: ModuleName;
  fn: string;
  /** Parameter list as written, to know whether it takes a form. */
  params: string[];
  source: string;
}

const sourceOf = (module: ModuleName) => readFileSync(path.join(process.cwd(), "src", "modules", module, "actions.ts"), "utf8");

/** Splits at commas that are not inside brackets. */
function splitParams(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if ("([{<".includes(ch)) depth++;
    else if (")]}>".includes(ch)) depth--;
    if (ch === "," && depth === 0) {
      out.push(current.trim());
      current = "";
    } else current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

let cache: Map<string, ActionInfo> | undefined;

export function catalog(): Map<string, ActionInfo> {
  if (cache) return cache;
  const found = new Map<string, ActionInfo>();
  for (const area of moduleNames) {
    const text = sourceOf(area);
    for (const match of text.matchAll(/^export async function (\w+)\(/gm)) {
      const fn = match[1]!;
      const name = `${area}.${fn}`;
      if (HELD_BACK.has(name)) continue;
      let depth = 1;
      let at = match.index + match[0].length;
      for (; at < text.length && depth; at++) depth += text[at] === "(" ? 1 : text[at] === ")" ? -1 : 0;
      const params = splitParams(text.slice(match.index + match[0].length, at - 1));
      const end = text.indexOf("\n}\n", at);
      found.set(name, { name, module: area, fn, params, source: text.slice(match.index, end < 0 ? undefined : end + 2) });
    }
  }
  cache = found;
  return found;
}

/** The action's code with the helpers of the same file it uses: the field names are read from here. */
export function describe(name: string): string {
  const info = catalog().get(name);
  if (!info) throw new Error(`There is no action called ${name}. Use list_actions.`);
  const file = sourceOf(info.module);
  const helpers = [...file.matchAll(/^(?:const|function|async function) (\w+)[\s\S]*?\n(?:\}\);|\}|\S.*;)\n/gm)]
    .filter((m) => new RegExp(`\\b${m[1]}\\b`).test(info.source))
    .map((m) => m[0].trim());
  return [...helpers, info.source].join("\n\n").slice(0, 12_000);
}

export type FieldValue = string | number | boolean | null | (string | number)[];

export interface FileInput { field: string; file: File }

export interface Outcome { ok: boolean; result: unknown }

/** Runs one action. Screens are redirected after some saves; that is reported as where the record can be opened. */
export async function runAction(name: string, input: { fields?: Record<string, FieldValue>; args?: unknown[]; files?: FileInput[] }): Promise<Outcome> {
  const info = catalog().get(name);
  if (!info) throw new Error(`There is no action called ${name}. Use list_actions.`);
  const loaded = (await MODULES[info.module]()) as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const fn = loaded[info.fn]!;

  let args: unknown[] = input.args ?? [];
  if (info.params.some((p) => /:\s*FormData\b/.test(p))) {
    const form = new FormData();
    for (const [key, value] of Object.entries(input.fields ?? {})) {
      for (const one of Array.isArray(value) ? value : [value]) if (one !== null) form.append(key, String(one));
    }
    for (const { field, file } of input.files ?? []) form.set(field, file);
    // Screens send a key of their own so that a double press saves once.
    if (/requestKey/.test(describe(name)) && !form.has("requestKey")) form.set("requestKey", randomUUID());
    // The first parameter of a screen's action is the previous answer, which is empty here.
    args = info.params.map((p) => (/:\s*FormData\b/.test(p) ? form : {}));
  }

  try {
    const result = await fn(...args);
    const error = (result as { error?: unknown } | undefined)?.error;
    return { ok: typeof error !== "string", result: result ?? { done: true } };
  } catch (error) {
    const digest = (error as { digest?: unknown }).digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT")) return { ok: true, result: { done: true, open: digest.split(";")[2] } };
    throw error;
  }
}
