"use server";

import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";

import * as feedback from "./service";

async function change(form: FormData, work: Parameters<typeof runAction>[1]) {
  const state = await runAction(form, work);
  revalidatePath("/patients/feedback", "layout");
  return state;
}

export async function addConcern(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => `Saved as ${(await feedback.addConcern(actor, f("branchId"), {
    kind: f("kind"), category: f("category"), departmentId: f("departmentId"), uhid: f("uhid"), personName: f("personName"), phone: f("phone"), urgent: f("urgent") === "on", channel: f("channel"), description: f("description"), requestKey: f("requestKey"),
  })).number}.`);
}
export async function handleConcern(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await feedback.handleConcern(actor, f("id"), { step: f("step"), userId: f("userId"), text: f("text"), version: Number(f("version")) })));
}
export async function addRating(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const answers = form.getAll("question").map((q, i) => ({ question: String(q), score: f(`score:${i}`) }));
    await feedback.addRating(actor, f("branchId"), { answers, departmentId: f("departmentId"), uhid: f("uhid"), channel: f("channel"), comment: f("comment"), requestKey: f("requestKey") });
    return "Thank you. Saved.";
  });
}
