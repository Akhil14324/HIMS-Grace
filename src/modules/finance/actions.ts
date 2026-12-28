"use server";

import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";

import * as finance from "./service";

async function change(form: FormData, work: Parameters<typeof runAction>[1]) {
  const state = await runAction(form, work);
  for (const path of ["/billing/suppliers", "/billing/expenses", "/billing/supplier-payments"]) revalidatePath(path, "layout");
  return state;
}

export async function addExpense(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => `Saved as ${(await finance.addExpense(actor, f("branchId"), {
    vendorId: f("vendorId"), payeeName: f("payeeName"), category: f("category"), description: f("description"), invoiceNumber: f("invoiceNumber"), invoiceDate: f("invoiceDate"), dueOn: f("dueOn"), amount: f("amount"), taxAmount: f("taxAmount"), requestKey: f("requestKey"),
  })).number}.`);
}
export async function cancelExpense(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await finance.cancelExpense(actor, f("id"), { reason: f("reason"), version: Number(f("version")) }); return "Cancelled."; });
}
/** Each open bill sends its kind, its ID and how much of it is paid. */
export async function enterPayment(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const ids = form.getAll("billId").map(String), kinds = form.getAll("billKind").map(String), amounts = form.getAll("billAmount").map(String);
    const made = await finance.enterPayment(actor, f("branchId"), {
      vendorId: f("vendorId") || undefined, expenseId: f("expenseId") || undefined, lines: ids.map((id, i) => ({ id, kind: kinds[i] ?? "", amount: amounts[i] ?? "" })), mode: f("mode"), reference: f("reference"), paidOn: f("paidOn"), note: f("note"), requestKey: f("requestKey"),
    });
    return `Entered as ${made.number}. Somebody else has to approve it.`;
  });
}
export async function decidePayment(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { const approve = f("answer") === "approve"; await finance.decidePayment(actor, f("id"), { approve, note: f("note"), version: Number(f("version")) }); return approve ? "Approved." : "Refused."; });
}
export async function cancelPayment(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await finance.cancelPayment(actor, f("id"), { reason: f("reason"), version: Number(f("version")) }); return "Cancelled. The bills are open again."; });
}
