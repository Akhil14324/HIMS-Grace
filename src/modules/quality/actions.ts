"use server";

import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";

import * as quality from "./service";

async function change(form: FormData, work: Parameters<typeof runAction>[1]) {
  const state = await runAction(form, work);
  revalidatePath("/operations/quality", "layout");
  return state;
}
const infection = (f: (name: string) => string) => ({
  kind: f("kind"), onsetOn: f("onsetOn"), organism: f("organism"), multiResistant: f("multiResistant") === "on", isolation: f("isolation") === "on", details: f("details"), notifiable: f("notifiable") === "on", authorityToldOn: f("authorityToldOn"), authorityReference: f("authorityReference"),
});

export async function reportInfection(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => `Reported as ${(await quality.reportInfection(actor, f("branchId"), { ...infection(f), admissionId: f("admissionId") || undefined, uhid: f("uhid"), requestKey: f("requestKey") })).number}.`);
}
export async function updateInfection(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await quality.updateInfection(actor, f("id"), { ...infection(f), version: Number(f("version")) })));
}
export async function closeInfection(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await quality.closeInfection(actor, f("id"), { note: f("note"), version: Number(f("version")) }); return "Closed."; });
}
export async function reportExposure(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => `Reported as ${(await quality.reportExposure(actor, f("branchId"), { personName: f("personName"), departmentId: f("departmentId"), kind: f("kind"), occurredAt: f("occurredAt"), description: f("description"), actionTaken: f("actionTaken"), followUpOn: f("followUpOn"), requestKey: f("requestKey") })).number}.`);
}
export async function closeExposure(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await quality.closeExposure(actor, f("id"), { note: f("note"), version: Number(f("version")) }); return "Closed."; });
}
export async function saveTopic(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await quality.saveTopic(actor, f("branchId"), { id: f("id") || undefined, title: f("title"), questions: f("questions"), isActive: f("isActive") === "on", version: Number(f("version")) })));
}
export async function recordAuditOf(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const answers = form.getAll("question").map((q, i) => ({ question: String(q), answer: f(`answer:${i}`) }));
    return `Saved as ${(await quality.recordAuditOf(actor, f("branchId"), { topicId: f("topicId"), departmentId: f("departmentId"), doneOn: f("doneOn"), answers, finding: f("finding"), action: f("action"), actionDueOn: f("actionDueOn"), requestKey: f("requestKey") })).number}.`;
  });
}
export async function finishAction(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await quality.finishAction(actor, f("id"), { note: f("note"), version: Number(f("version")) }); return "Done."; });
}
