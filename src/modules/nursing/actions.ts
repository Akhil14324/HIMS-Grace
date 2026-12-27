"use server";

import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";
import type { Actor } from "@/modules/access/service";

import * as ward from "./service";

type Work = (actor: Actor, field: (name: string) => string) => Promise<string | void>;

async function change(form: FormData, work: Work) {
  const state = await runAction(form, work);
  revalidatePath("/ipd/admissions/[id]", "page");
  revalidatePath("/ipd/ward", "layout");
  return state;
}

/** Fields named "<prefix><id>", for lists whose rows are not known here. */
const byId = (form: FormData, prefix: string) => Object.fromEntries([...form].flatMap(([k, v]) => (k.startsWith(prefix) && typeof v === "string" ? [[k.slice(prefix.length), v]] : [])));

export async function recordDose(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const row = await ward.recordDose(actor, { lineId: f("lineId"), dueAt: f("dueAt"), status: f("status"), patientId: f("patientId"), reason: f("reason"), checkedById: f("checkedById") });
    return row.status === "GIVEN" ? "Recorded as given." : "Recorded as not given.";
  });
}

export async function askPharmacy(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const request = await ward.askPharmacy(actor, f("admissionId"), { storeId: f("storeId"), urgent: f("urgent") === "on", quantities: byId(form, "q:"), requestKey: f("requestKey") });
    return `Request ${request.number} sent to the pharmacy.`;
  });
}

export async function receiveMedicines(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    await ward.receiveMedicines(actor, f("id"), { version: Number(f("version")), lines: Object.entries(byId(form, "q:")).map(([lineId, quantity]) => ({ lineId, quantity })) });
    return "Received.";
  });
}

export async function closeRequest(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await ward.closeMedicineRequest(actor, f("id"), { reason: f("reason"), version: Number(f("version")) }); return "Request closed."; });
}

export async function returnMedicines(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    await ward.returnFromWard(actor, f("saleId"), { reason: f("reason"), requestKey: f("requestKey"), lines: Object.entries(byId(form, "q:")).filter(([, q]) => q.trim()).map(([saleLineId, quantity]) => ({ saleLineId, quantity })) });
    return "Sent back to the pharmacy.";
  });
}

export async function takeFromStore(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const [storeId, itemId] = f("item").split(":");
    await ward.takeFromStore(actor, f("admissionId"), { storeId, itemId: itemId ?? "", quantity: f("quantity"), requestKey: f("requestKey") });
    return "Saved.";
  });
}

export async function saveDocument(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const sign = f("sign") === "1";
    await ward.saveDocument(actor, f("admissionId"), f("type"), { get: f, version: Number(f("version")), sign, reason: f("reason") });
    return sign ? "Signed." : "Draft saved.";
  });
}

export async function addNote(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await ward.addNote(actor, f("admissionId"), f("type"), f("text")); return "Signed and saved."; });
}
export async function amendNote(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await ward.amendNote(actor, f("id"), { text: f("text"), reason: f("reason") }); return "Corrected."; });
}
export async function addOrder(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await ward.addOrder(actor, f("admissionId"), { kind: f("kind"), description: f("description"), orderedById: f("orderedById") }); return "Order saved."; });
}
export async function stopOrder(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await ward.stopOrder(actor, f("id"), f("reason")); return "Order stopped."; });
}
export async function markOrdersSeen(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await ward.markOrdersSeen(actor, f("admissionId")); return "Marked as read."; });
}
export async function addFluid(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await ward.addFluid(actor, f("admissionId"), { kind: f("kind"), amountMl: f("amountMl") }); return "Saved."; });
}
export async function takeBackFluid(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await ward.takeBackFluid(actor, f("id")); return "Taken back."; });
}
export async function giveHandover(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    await ward.giveHandover(actor, f("admissionId"), { situation: f("situation"), background: f("background"), assessment: f("assessment"), recommendation: f("recommendation") });
    return "Handover saved. The next nurse has to take it.";
  });
}
export async function takeHandover(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await ward.takeHandover(actor, f("id")); return "Taken over."; });
}
export async function reportIncident(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const row = await ward.reportIncident(actor, { branchId: f("branchId"), admissionId: f("admissionId"), kind: f("kind"), severity: f("severity"), occurredAt: f("occurredAt"), description: f("description"), actionTaken: f("actionTaken") });
    return `Incident ${row.number} reported.`;
  });
}
export async function reviewIncident(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await ward.reviewIncident(actor, f("id"), { note: f("note"), version: Number(f("version")) }); return "Reviewed."; });
}
