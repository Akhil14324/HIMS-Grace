"use server";

import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";
import { requireActor } from "@/modules/access/current";
import type { Actor } from "@/modules/access/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";
import type { Hit } from "@/modules/results/service";
import { recordNotice } from "@/modules/results/service";

import * as lab from "./service";

type Work = (actor: Actor, field: (name: string) => string) => Promise<string | void>;

/** Also after a refusal, so that the page shows what somebody else changed. */
async function change(form: FormData, run: Work) {
  const state = await runAction(form, run);
  revalidatePath("/laboratory", "layout");
  return state;
}

export async function findOrders(query: string): Promise<Hit[]> {
  const actor = await requireActor();
  const branch = await shownBranch(await myBranches(actor));
  return branch ? lab.findLabOrders(actor, branch.id, String(query)) : [];
}

export async function collect(_: ActionState, form: FormData) {
  return change(form, async (actor) => {
    const samples = await lab.collect(actor, form.getAll("requestId").map(String));
    return `Collected: ${samples.map((s) => s.number).join(", ")}. Print the labels below.`;
  });
}

export async function receive(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await lab.receiveSample(actor, f("id"), Number(f("version"))); return "Received."; });
}

export async function reject(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await lab.rejectSample(actor, f("id"), Number(f("version")), f("reason")); return "Rejected. A new sample is asked for."; });
}

/** Fields named "value:<line>" and "note:<line>". */
const lines = (form: FormData, prefix: string) => Object.fromEntries([...form.entries()].flatMap(([name, value]) =>
  (name.startsWith(`${prefix}:`) && typeof value === "string" ? [[name.slice(prefix.length + 1), value]] : [])));

export async function saveResults(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const { critical } = await lab.saveResults(actor, f("id"), {
      version: Number(f("version")), values: lines(form, "value"), notes: lines(form, "note"), method: f("method"), comment: f("comment"), reason: f("reason"),
    });
    return critical ? "Saved. There is a critical value: tell the doctor now." : "Saved. Not signed yet.";
  });
}

export async function tell(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await recordNotice(actor, "laboratory", f("id"), { toldName: f("toldName"), toldAt: f("toldAt"), readBack: f("readBack") === "on" })));
}

export async function sign(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await lab.signResults(actor, f("id"), Number(f("version"))); return "Signed. The doctor can see it now."; });
}
