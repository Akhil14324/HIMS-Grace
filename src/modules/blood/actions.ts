"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { runAction, type ActionState } from "@/modules/access/action";

import * as blood from "./service";

async function change(form: FormData, work: Parameters<typeof runAction>[1]) {
  const state = await runAction(form, work);
  revalidatePath("/laboratory/blood", "layout");
  return state;
}
const NO_PRICE = "This kind of blood has no price yet, so it is not on the bill. Billing has to add it.";

export async function receiveUnit(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const unit = await blood.receiveUnit(actor, { branchId: f("branchId"), number: f("number"), source: f("source"), component: f("component"), group: f("group"), collectedOn: f("collectedOn"), expiresOn: f("expiresOn"), volumeMl: f("volumeMl"), tested: f("tested") === "on" });
    return `Bag ${unit.number} is in stock.`;
  });
}
export async function discardUnit(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await blood.discardUnit(actor, f("id"), { reason: f("reason"), version: Number(f("version")) }); return "Discarded."; });
}
export async function requestBlood(_: ActionState, form: FormData) {
  let id = "";
  const state = await change(form, async (actor, f) => {
    id = (await blood.requestBlood(actor, { encounterId: f("encounterId"), component: f("component"), units: f("units"), urgency: f("urgency"), reason: f("reason"), neededAt: f("neededAt"), requestKey: f("requestKey") })).id;
  });
  if (id) redirect(`/laboratory/blood/requests/${id}`);
  return state;
}
export async function recordGroup(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await blood.recordGroup(actor, f("id"), { group: f("group"), confirmed: f("confirmed") === "on", version: Number(f("version")) }); return "Group saved."; });
}
export async function reserveUnit(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => (await blood.reserveUnit(actor, f("id"), { unitId: f("unitId"), result: f("result"), note: f("note") })) ? "The bag is kept for this patient." : "It does not match. The bag is back in stock. Try another.");
}
export async function releaseUnit(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await blood.releaseUnit(actor, f("id"), f("unitId")); return "Back in stock."; });
}
export async function issueUnit(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const made = await blood.issueUnit(actor, f("id"), { unitId: f("unitId"), takenBy: f("takenBy"), reason: f("reason") });
    return `Given out as ${made.number}.${made.priced ? "" : ` ${NO_PRICE}`}`;
  });
}
export async function takeBackUnit(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => (await blood.takeBackUnit(actor, f("id"), f("reason"))) === "stock" ? "Back in stock. The charge is taken off." : "Too long out of the fridge, so it is discarded. The charge is taken off.");
}
export async function giveConsent(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await blood.giveBloodConsent(actor, f("id"), { giver: f("giver"), language: f("language"), explained: f("explained") === "on" }); return "Consent recorded."; });
}
export async function startTransfusion(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await blood.startTransfusion(actor, f("id"), { checkedById: f("checkedById"), sameNumber: f("sameNumber") }); return "Started. Stay with the patient for the first 15 minutes."; });
}
export async function finishTransfusion(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await blood.finishTransfusion(actor, f("id"), { givenMl: f("givenMl"), reaction: f("reaction"), details: f("details") }); return "Saved."; });
}
export async function closeRequest(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await blood.closeRequest(actor, f("id"), f("reason")); return "Closed."; });
}
