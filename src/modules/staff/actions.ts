"use server";

import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";

import * as staff from "./service";

async function change(form: FormData, work: Parameters<typeof runAction>[1]) {
  const state = await runAction(form, work);
  revalidatePath("/operations/staff", "layout");
  revalidatePath("/my-work/shifts");
  return state;
}
const person = (f: (name: string) => string) => ({
  number: f("number"), name: f("name"), designation: f("designation"), departmentId: f("departmentId"), phone: f("phone"), emergencyContact: f("emergencyContact"), employment: f("employment"), joinedOn: f("joinedOn"), leftOn: f("leftOn"),
  registrationNumber: f("registrationNumber"), registrationValidTo: f("registrationValidTo"), employeeId: f("employeeId"),
});

export async function addStaff(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => `${(await staff.addStaff(actor, f("branchId"), person(f))).name} added.`);
}
export async function updateStaff(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await staff.updateStaff(actor, f("id"), { ...person(f), version: Number(f("version")) })));
}
export async function addTraining(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await staff.addTraining(actor, f("id"), { title: f("title"), heldOn: f("heldOn"), validTo: f("validTo") })));
}
export async function removeTraining(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await staff.removeTraining(actor, f("id")); return "Removed."; });
}
export async function saveShift(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await staff.saveShift(actor, f("branchId"), { id: f("id") || undefined, code: f("code"), name: f("name"), start: f("start"), hours: f("hours"), isActive: f("isActive") === "on", version: Number(f("version")) })));
}
export async function assignShifts(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const made = await staff.assignShifts(actor, f("branchId"), { staffIds: form.getAll("staffId").map(String), shiftId: f("shiftId"), from: f("from"), to: f("to") });
    return made ? `${made} shift${made === 1 ? "" : "s"} planned.` : "These shifts were planned already.";
  });
}
export async function removeShift(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await staff.removeShift(actor, f("id"), f("reason")); return "Taken off."; });
}
export async function markAttendance(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await staff.markAttendance(actor, f("staffId"), { date: f("date"), status: f("status"), in: f("in"), out: f("out"), note: f("note"), version: Number(f("version")) })));
}
export async function clockSelf(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { const out = f("step") === "out"; await staff.clockSelf(actor, out ? "out" : "in"); return out ? "Marked. Goodbye." : "Your arrival is marked."; });
}
export async function askLeave(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => `Asked for as ${(await staff.askLeave(actor, { type: f("type"), from: f("from"), to: f("to"), reason: f("reason"), requestKey: f("requestKey") })).number}.`);
}
export async function cancelLeave(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await staff.cancelLeave(actor, f("id")); return "Cancelled."; });
}
export async function decideLeave(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { const approve = f("answer") === "approve"; await staff.decideLeave(actor, f("id"), { approve, note: f("note"), version: Number(f("version")) }); return approve ? "Approved." : "Refused."; });
}
