"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { runAction, type ActionState } from "@/modules/access/action";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied, type Actor } from "@/modules/access/service";

import * as pharmacy from "./service";

type Work = (actor: Actor, field: (name: string) => string) => Promise<string | void>;

async function change(form: FormData, work: Work, goTo?: () => string | undefined): Promise<ActionState> {
  const state = await runAction(form, work);
  revalidatePath("/pharmacy", "layout");
  revalidatePath("/operations", "layout");
  const next = goTo?.();
  if (next && !state.error) redirect(next);
  return state;
}
const all = (form: FormData, name: string) => form.getAll(name).map((v) => (typeof v === "string" ? v : ""));

export async function search(query: string): Promise<pharmacy.Found[]> {
  const actor = await requireActor();
  return typeof query === "string" ? pharmacy.find(actor, query) : [];
}

export async function itemForSale(storeId: string, itemId: string): Promise<pharmacy.SaleItem | null> {
  const actor = await requireActor();
  try { return await pharmacy.itemForSale(actor, storeId, itemId); } catch (error) { if (error instanceof AccessDenied || error instanceof Invalid) return null; throw error; }
}

export async function sell(_: ActionState, form: FormData) {
  let id: string | undefined;
  return change(form, async (actor, f) => {
    let rows: unknown;
    try { rows = JSON.parse(f("lines") || "[]"); } catch { rows = null; }
    if (!Array.isArray(rows)) throw new Invalid("Reload the page and try again.");
    const text = (row: Record<string, unknown>, name: string) => String(row?.[name] ?? "");
    const [modes, amounts, references] = [all(form, "mode"), all(form, "amount"), all(form, "reference")];
    id = (await pharmacy.sell(actor, {
      storeId: f("storeId"), prescriptionId: f("prescriptionId") || undefined, patientId: f("patientId") || undefined, customerName: f("customerName"), customerMobile: f("customerMobile"), prescriberName: f("prescriberName"), prescriberAddress: f("prescriberAddress"),
      allergyChecked: f("allergyChecked") === "on", requestKey: f("requestKey"), tenders: amounts.map((amount, i) => ({ amount: amount.trim(), mode: modes[i] ?? "", reference: references[i] ?? "" })).filter((t) => t.amount),
      lines: rows.map((r) => ({ batchId: text(r, "batchId"), quantity: text(r, "quantity"), prescriptionLineId: text(r, "prescriptionLineId") || null, substituteReason: text(r, "substituteReason"), checkedById: text(r, "checkedById") || null })),
    })).id;
  }, () => id && `/pharmacy/sales/${id}?saved=1`);
}

export async function returnSale(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const [ids, quantities, states] = [all(form, "saleLineId"), all(form, "quantity"), all(form, "condition")];
    const back = await pharmacy.returnSale(actor, f("id"), { reason: f("reason"), requestKey: f("requestKey"), lines: ids.map((saleLineId, i) => ({ saleLineId, quantity: quantities[i] ?? "", sealed: states[i] === "sealed" })) });
    return `Return ${back.number} saved. Money to pay back waits for approval.`;
  });
}
export async function askDiscount(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => `Request ${(await pharmacy.askDiscount(actor, f("id"), { amount: f("amount"), reason: f("reason"), requestKey: f("requestKey") })).number} sent to the approver.`);
}
export async function askRefund(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => `Request ${(await pharmacy.askRefund(actor, f("id"), { reason: f("reason"), requestKey: f("requestKey") })).number} sent to the approver.`);
}
export async function payBack(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => `Paid back, ${(await pharmacy.payBack(actor, f("id"), f("approvalId"), { mode: f("mode"), reference: f("reference"), requestKey: f("requestKey") })).number}.`);
}

export async function issueMedicines(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const [ids, batches, quantities, reasons, checks] = ["lineId", "batchId", "quantity", "substituteReason", "checkedById"].map((n) => all(form, n));
    const sale = await pharmacy.issueMedicines(actor, f("id"), { requestKey: f("requestKey"), version: Number(f("version")), lines: ids.map((lineId, i) => ({ lineId, batchId: batches[i] ?? "", quantity: quantities[i] ?? "", substituteReason: reasons[i], checkedById: checks[i] })).filter((l) => l.quantity.trim()) });
    return `Issued, ${sale.number}. It is on the running bill.`;
  });
}
export async function closeRequest(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => pharmacy.closeMedicineRequest(actor, f("id"), { reason: f("reason"), version: Number(f("version")) }));
}
export async function checkWardReturn(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => pharmacy.checkWardReturn(actor, f("id"), f("good") === "yes"));
}
