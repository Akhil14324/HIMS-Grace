"use server";

import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";
import { Invalid } from "@/modules/access/errors";
import type { Actor } from "@/modules/access/service";

import * as leaving from "./service";

type Work = (actor: Actor, field: (name: string) => string) => Promise<string | void>;

async function change(form: FormData, work: Work) {
  const state = await runAction(form, work);
  revalidatePath("/ipd", "layout");
  return state;
}

export async function decide(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await leaving.decideDischarge(actor, f("id"), Number(f("version"))); return "Discharge decided. The clock is running."; });
}
export async function withdraw(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await leaving.withdrawDecision(actor, f("id"), { reason: f("reason"), version: Number(f("version")) }); return "The patient stays."; });
}
export async function confirmStep(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await leaving.confirmStep(actor, f("id"), f("step")); return "Confirmed."; });
}
export async function explainDelay(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await leaving.explainDelay(actor, f("id"), f("step"), f("reason")); return "Saved."; });
}
export async function interimBill(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => `Interim bill ${(await leaving.issueInterimBill(actor, f("id"), f("requestKey"))).number} issued.`);
}
export async function finalBill(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { const bill = await leaving.issueFinalBill(actor, f("id"), f("requestKey")); return bill ? `Final bill ${bill.number} issued.` : "Everything was billed already. The bill is closed."; });
}
export async function takeBalance(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await leaving.takeBalance(actor, f("id"), { tender: { mode: f("mode"), amount: f("amount"), reference: f("reference") }, requestKey: f("requestKey") }); return "Payment saved."; });
}
export async function askApproval(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => `Request ${(await leaving.askApproval(actor, f("id"), { kind: f("kind"), amount: f("amount"), reason: f("reason"), requestKey: f("requestKey") })).number} sent for approval.`);
}
export async function payBack(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await leaving.payBackBalance(actor, f("id"), { approvalId: f("approvalId"), mode: f("mode"), reference: f("reference"), requestKey: f("requestKey") }); return "Paid back."; });
}
export async function dischargePatient(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => `Discharged, ${(await leaving.discharge(actor, f("id"), Number(f("version")))).minutes} minutes after the decision.`);
}
export async function undoDischarge(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await leaving.undoDischarge(actor, f("id"), { bedId: f("bedId"), reason: f("reason") }); return "The discharge is undone."; });
}
export async function saveSummary(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    let content: unknown;
    try { content = JSON.parse(f("content")); } catch { throw new Invalid("The summary could not be read. Reload the page and try again."); }
    const sign = f("sign") === "1";
    await leaving.saveSummary(actor, f("id"), { content, version: Number(f("version")), sign, reason: f("reason") });
    return sign ? "Signed." : "Draft saved.";
  });
}
