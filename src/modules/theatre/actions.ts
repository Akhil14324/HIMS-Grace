"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { runAction, type ActionState } from "@/modules/access/action";
import type { Actor } from "@/modules/access/service";

import * as clinical from "./clinical";
import { TEAM_ROLES } from "./policy";
import * as theatre from "./service";

type Field = (name: string) => string;

async function change(form: FormData, work: (actor: Actor, field: Field) => Promise<string | void>) {
  const state = await runAction(form, work);
  revalidatePath("/operation-theatre", "layout");
  return state;
}
const when = (f: Field) => ({ theatreId: f("theatreId"), date: f("date"), time: f("time"), minutes: Number(f("minutes")) });
/** Fields named `name0`, `name1`… as rows. */
const rows = <K extends string>(form: FormData, names: K[], max = 60) => Array.from({ length: max }, (_, i) => i)
  .filter((i) => names.some((n) => form.has(`${n}${i}`))).map((i) => Object.fromEntries(names.map((n) => [n, String(form.get(`${n}${i}`) ?? "")])) as Record<K, string>);
const paper = (form: FormData, f: Field, names: string[]) => ({
  fields: Object.fromEntries(names.map((n) => [n, f(n)])), version: Number(f("version")), signed: Number(f("signed")), sign: form.get("sign") === "on", reason: f("reason"),
});

export async function book(_: ActionState, form: FormData) {
  let id = "";
  const state = await change(form, async (actor, f) => {
    const made = await theatre.createBooking(actor, {
      ...when(f), visitId: f("visitId"), departmentId: f("departmentId"), diagnosis: f("diagnosis"), anaesthesia: f("anaesthesia"), packageId: f("packageId"), requestKey: f("key"),
      surgeryIds: form.getAll("surgeryId").map(String), sides: Object.fromEntries(form.getAll("surgeryId").map((s) => [String(s), f(`side:${s}`)])),
      team: Object.keys(TEAM_ROLES).flatMap((role) => form.getAll(role).map(String).filter(Boolean).map((userId) => ({ userId, role }))),
    });
    id = made.id;
  });
  if (id) redirect(`/operation-theatre/${id}`);
  return state;
}

export async function move(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await theatre.moveBooking(actor, f("id"), { ...when(f), reason: f("reason"), version: Number(f("version")) }); return "Moved."; });
}
export async function cancel(_: ActionState, form: FormData) {
  return change(form, (actor, f) => theatre.cancelBooking(actor, f("id"), { reason: f("reason"), version: Number(f("version")) }));
}
export async function setMember(_: ActionState, form: FormData) {
  return change(form, (actor, f) => theatre.setTeamMember(actor, f("id"), { memberId: f("memberId") || undefined, userId: f("userId"), role: f("role"), version: Number(f("version")) }));
}
export async function addSurgery(_: ActionState, form: FormData) {
  return change(form, (actor, f) => theatre.addSurgery(actor, f("id"), { surgeryId: f("surgeryId"), side: f("side"), version: Number(f("version")) }));
}
export async function setSide(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await theatre.setSide(actor, f("id"), { procedureId: f("procedureId"), side: f("side"), version: Number(f("version")) }); return "Saved. A new consent for the surgery is needed."; });
}
export async function joinAdmission(_: ActionState, form: FormData) {
  return change(form, (actor, f) => theatre.joinAdmission(actor, f("id"), Number(f("version"))));
}

export async function start(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await theatre.startSurgery(actor, f("id"), { version: Number(f("version")), emergencyReason: f("emergencyReason") }); return "Started."; });
}
export async function finish(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const unpriced = await theatre.finishSurgery(actor, f("id"), { version: Number(f("version")) });
    return unpriced.length ? `Finished. No price is set for ${unpriced.join(", ")}, so Billing has to add it.` : "Finished. The charges are on the bill.";
  });
}
export async function recovery(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await theatre.toRecovery(actor, f("id"), { version: Number(f("version")) }); return "In recovery."; });
}
export async function leave(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await theatre.leaveRecovery(actor, f("id"), { version: Number(f("version")) }); return "Completed."; });
}

export async function saveAssessment(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const input = paper(form, f, ["history", "examination", "airway", "riskGrade", "plan", "outcome", "conditions"]);
    await clinical.saveAssessment(actor, f("id"), input);
    return input.sign ? "Signed." : "Draft saved.";
  });
}
export async function saveNote(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const input = paper(form, f, ["firstCut", "procedure", "findings", "specimen", "bloodLossMl", "diagnosisAfter", "plan"]);
    await clinical.saveTheatreNote(actor, f("id"), { ...input, implants: rows(form, ["name", "batch", "serial"]) });
    return input.sign ? "Signed." : "Draft saved.";
  });
}
export async function giveConsent(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    // One choice: the patient, or a guardian by name.
    const giver = f("giver");
    await clinical.giveConsent(actor, f("id"), {
      kind: f("kind"), procedure: f("procedure"), language: f("language"), risksExplained: form.get("risksExplained") === "on",
      givenBy: giver === "PATIENT" || !giver ? giver : "GUARDIAN", contactId: giver,
    });
    return "Consent recorded.";
  });
}
export async function recordChecklist(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    await clinical.recordChecklist(actor, f("id"), { stage: f("stage"), answers: rows(form, ["question", "answer", "note"]) });
    return "Checklist recorded.";
  });
}
export async function saveAnaesthesia(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const sign = form.get("sign") === "on";
    await clinical.saveAnaesthesia(actor, f("id"), {
      type: f("type"), preInduction: Object.fromEntries(["fastingHours", "bloodPressure", "pulse", "spo2", "remarks"].map((k) => [k, f(k)])),
      medicines: rows(form, ["name", "dose", "at"]), events: f("events"), afterStatus: f("afterStatus"), fitToLeave: form.get("fitToLeave") === "on", sign, version: Number(f("version")),
    });
    return sign ? "Signed." : "Saved.";
  });
}
export async function sendSpecimen(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const sent = await clinical.sendSpecimen(actor, f("id"), { serviceId: f("serviceId"), priority: f("priority"), specimen: f("specimen"), key: f("key") });
    return sent.status === "UNROUTED" ? `Request ${sent.number} saved, but no laboratory is set up to perform it.` : `Request ${sent.number} sent to the laboratory.`;
  });
}
export async function useItems(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const items = rows(form, ["itemId", "quantity"]).filter((r) => r.itemId || r.quantity);
    const sale = await theatre.recordItemsUsed(actor, f("id"), { storeId: f("storeId"), items, requestKey: f("key") });
    return `Saved as ${sale.number}.`;
  });
}
