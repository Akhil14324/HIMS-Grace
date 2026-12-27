"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { runAction, type ActionState } from "@/modules/access/action";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied, type Actor } from "@/modules/access/service";

import { ITEM_FLAGS } from "./policy";
import * as stores from "./service";

type Field = (name: string) => string;
type Work = (actor: Actor, field: Field) => Promise<string | void>;

async function change(form: FormData, work: Work, goTo?: () => string | undefined): Promise<ActionState> {
  const state = await runAction(form, work);
  revalidatePath("/operations", "layout");
  revalidatePath("/pharmacy", "layout");
  const next = goTo?.();
  if (next && !state.error) redirect(next);
  return state;
}

/** The lines a form with many rows sends as one field: the named values of each, as text. */
function linesOf<K extends string>(field: Field, names: readonly K[]): Record<K, string>[] {
  let rows: unknown;
  try { rows = JSON.parse(field("lines") || "[]"); } catch { rows = null; }
  if (!Array.isArray(rows) || rows.some((r) => !r || typeof r !== "object")) throw new Invalid("Reload the page and try again.");
  return rows.map((r: Record<string, unknown>) => Object.fromEntries(names.map((n) => [n, String(r[n] ?? "")])) as Record<K, string>);
}
const BATCH = ["batchId", "quantity"] as const;
const version = (f: Field) => Number(f("version"));

// ───── Looking things up while typing ─────

const quietly = async <T,>(work: Promise<T>, otherwise: T): Promise<T> => {
  try { return await work; } catch (error) { if (error instanceof AccessDenied || error instanceof Invalid) return otherwise; throw error; }
};
export async function findItems(query: string, storeId?: string): Promise<stores.ItemHit[]> {
  const actor = await requireActor();
  return typeof query === "string" ? quietly(stores.searchItems(actor, query, { storeId: storeId || undefined }), []) : [];
}
export async function findBatches(storeId: string, itemId: string, all: boolean): Promise<stores.BatchChoice[]> {
  const actor = await requireActor();
  return quietly(stores.batchesFor(actor, storeId, [itemId], all === true).then((m) => m.get(itemId) ?? []), []);
}

// ───── Lists ─────

export async function saveItem(_: ActionState, form: FormData) {
  let id: string | undefined;
  return change(form, async (actor, f) => {
    const input = {
      code: f("code"), name: f("name"), genericName: f("genericName"), categoryId: f("categoryId"), form: f("form"), strength: f("strength"), unit: f("unit"), packSize: f("packSize"), hsn: f("hsn"), taxPercent: f("taxPercent"),
      minimumQuantity: f("minimumQuantity"), manufacturer: f("manufacturer"), schedule: f("schedule"), defaultRoute: f("defaultRoute"), defaultDoseUnit: f("defaultDoseUnit"), flags: ITEM_FLAGS.map(([k]) => k).filter((k) => form.get(k) === "on"),
    };
    const saved = await stores.saveItem(actor, f("id") || null, input, { version: version(f), isActive: f("isActive") ? f("isActive") === "true" : undefined });
    if (!f("id")) id = saved.id;
  }, () => id && `/operations/stores/items/${id}`);
}
export async function addCategory(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await stores.addCategory(actor, f("name"))));
}
export async function changeCategory(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await stores.changeCategory(actor, f("id"), { name: f("name"), isActive: f("isActive") === "true", version: version(f) })));
}
export async function saveVendor(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await stores.saveVendor(actor, f("id") || null, f("hospitalId"), {
    name: f("name"), gstin: f("gstin"), drugLicence: f("drugLicence"), phone: f("phone"), paymentDays: f("paymentDays"),
  }, { version: version(f), isActive: f("isActive") ? f("isActive") === "true" : undefined })));
}

// ───── Orders and receipts ─────

export async function saveOrder(_: ActionState, form: FormData) {
  let id: string | undefined;
  return change(form, async (actor, f) => {
    const input = { vendorId: f("vendorId"), expectedOn: f("expectedOn"), submit: f("step") !== "draft", lines: linesOf(f, ["itemId", "quantity", "price"]) };
    const saved = f("id") ? await stores.changeOrder(actor, f("id"), { ...input, version: version(f) }) : await stores.createOrder(actor, { ...input, storeId: f("storeId"), requestKey: f("requestKey") });
    id = saved.id;
  }, () => id && `/operations/stores/orders/${id}`);
}
export async function decideOrder(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await stores.decideOrder(actor, f("id"), { approve: f("decision") === "approve", reason: f("reason"), version: version(f) }); return f("decision") === "approve" ? "Approved." : "Sent back."; });
}
export async function cancelOrder(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => stores.cancelOrder(actor, f("id"), { reason: f("reason"), version: version(f) }));
}
export async function receiveGoods(_: ActionState, form: FormData) {
  let id: string | undefined;
  return change(form, async (actor, f) => {
    id = (await stores.receiveGoods(actor, {
      storeId: f("storeId"), vendorId: f("vendorId"), orderId: f("orderId"), invoiceNumber: f("invoiceNumber"), invoiceDate: f("invoiceDate"), requestKey: f("requestKey"), lines: linesOf(f, ["itemId", "batchNumber", "expiry", "quantity", "free", "price", "discount", "tax", "mrp"]),
    })).id;
  }, () => id && `/operations/stores/receipts/${id}?saved=1`);
}
export async function askReceiptCancel(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await stores.askReceiptCancel(actor, f("id"), { reason: f("reason"), version: version(f) }); return "Sent for approval. The stock has not changed yet."; });
}
export async function decideReceiptCancel(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await stores.decideReceiptCancel(actor, f("id"), { approve: f("decision") === "approve", version: version(f) }); return f("decision") === "approve" ? "Cancelled." : "Kept."; });
}

// ───── Moving, returning, counting ─────

export async function moveBetween(_: ActionState, form: FormData) {
  let done = false;
  return change(form, async (actor, f) => {
    await stores.moveBetween(actor, { fromStoreId: f("fromStoreId"), toStoreId: f("toStoreId"), reason: f("reason"), requestKey: f("requestKey"), lines: linesOf(f, BATCH) });
    done = true;
  }, () => (done ? `/operations/stores/move?store=${form.get("fromStoreId")}&saved=1` : undefined));
}
export async function askForStock(_: ActionState, form: FormData) {
  let id: string | undefined;
  return change(form, async (actor, f) => {
    id = (await stores.askForStock(actor, { fromStoreId: f("fromStoreId"), toStoreId: f("toStoreId"), note: f("note"), requestKey: f("requestKey"), lines: linesOf(f, ["itemId", "quantity"]) })).id;
  }, () => id && `/operations/stores/requests/${id}`);
}
export async function issueRequest(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await stores.issueRequest(actor, f("id"), { requestKey: f("requestKey"), version: version(f), lines: rowsOf(form) }); return "Issued. The stock has moved."; });
}
/** Rows of a plain form: the line, its batch and the quantity. */
const rowsOf = (form: FormData) => {
  const all = (name: string) => form.getAll(name).map(String);
  const [lines, batches, quantities] = [all("lineId"), all("batchId"), all("quantity")];
  return lines.map((lineId, i) => ({ lineId, batchId: batches[i] ?? "", quantity: quantities[i] ?? "" })).filter((r) => r.quantity.trim() && Number(r.quantity) !== 0);
};
export async function closeRequest(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => stores.closeRequest(actor, f("id"), version(f)));
}
export async function returnToVendor(_: ActionState, form: FormData) {
  let done = false;
  return change(form, async (actor, f) => {
    await stores.returnToVendor(actor, { storeId: f("storeId"), vendorId: f("vendorId"), reason: f("reason"), requestKey: f("requestKey"), lines: linesOf(f, BATCH) });
    done = true;
  }, () => (done ? "/operations/stores/vendor-returns?saved=1" : undefined));
}
export async function startCount(_: ActionState, form: FormData) {
  let id: string | undefined;
  return change(form, async (actor, f) => { id = (await stores.startCount(actor, f("storeId"))).id; }, () => id && `/operations/stores/counts/${id}`);
}
export async function saveCount(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const all = (name: string) => form.getAll(name).map(String), [counted, reasons] = [all("counted"), all("reason")];
    await stores.saveCount(actor, f("id"), { version: version(f), submit: f("step") === "submit", note: f("note"), lines: all("batchId").map((batchId, i) => ({ batchId, counted: counted[i] ?? "", reason: reasons[i] ?? "" })) });
    return f("step") === "submit" ? "Sent for approval." : "Saved.";
  });
}
export async function decideCount(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await stores.decideCount(actor, f("id"), { approve: f("decision") === "approve", note: f("note"), version: version(f) }); return f("decision") === "approve" ? "Approved. The stock now agrees with the count." : "Refused."; });
}
export async function recallBatch(_: ActionState, form: FormData) {
  let id: string | undefined;
  return change(form, async (actor, f) => { await stores.recallBatch(actor, f("id"), f("reason")); id = f("id"); }, () => id && `/operations/stores/batches/${id}?people=1`);
}
export async function endRecall(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await stores.endRecall(actor, f("id")); return "The batch may be given out again."; });
}
