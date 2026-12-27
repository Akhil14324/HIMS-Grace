"use server";

import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";
import { requireActor } from "@/modules/access/current";
import type { Actor } from "@/modules/access/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";
import type { Hit } from "@/modules/results/service";
import { recordNotice } from "@/modules/results/service";

import * as radiology from "./service";

type Work = (actor: Actor, field: (name: string) => string) => Promise<string | void>;

/** Also after a refusal, so that the page shows what somebody else changed. */
async function change(form: FormData, run: Work) {
  const state = await runAction(form, run);
  revalidatePath("/radiology", "layout");
  return state;
}

export async function findOrders(query: string): Promise<Hit[]> {
  const actor = await requireActor();
  const branch = await shownBranch(await myBranches(actor));
  return branch ? radiology.findScanOrders(actor, branch.id, String(query)) : [];
}

export async function book(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    await radiology.bookScan(actor, f("id"), { roomId: f("roomId"), at: f("at"), minutes: Number(f("minutes")), version: Number(f("version")) });
    return "Booked.";
  });
}

export async function cancelBooking(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await radiology.cancelBooking(actor, f("id"), Number(f("version"))); return "Booking cancelled. The room is free."; });
}

export async function start(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    // Each question is sent beside its answer, because an administrator writes the questions.
    const answers = Object.fromEntries(form.getAll("question").map((q, i) => [String(q), f(`answer:${i}`)]));
    await radiology.startScan(actor, f("id"), { answers, remark: f("remark"), approvedById: f("approvedById"), version: Number(f("version")) });
    return "Started.";
  });
}

export async function finish(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await radiology.finishScan(actor, f("id"), { films: Number(f("films")), version: Number(f("version")) }); return "Done. It waits for the report."; });
}

export async function saveFormF(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    await radiology.saveFormF(actor, f("id"), {
      relativeName: f("relativeName"), address: f("address"), livingSons: f("livingSons"), livingDaughters: f("livingDaughters"), referredBy: f("referredBy"), lastPeriod: f("lastPeriod"), weeks: f("weeks"),
      procedure: f("procedure"), indication: f("indication"), resultTo: f("resultTo"), patientDeclared: f("patientDeclared") === "on", doctorDeclared: f("doctorDeclared") === "on", date: f("date"),
    }, Number(f("version")));
    return "Form F saved. The radiologist signs it below.";
  });
}

export async function signFormF(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await radiology.signFormF(actor, f("id"), Number(f("version"))); return "Form F signed."; });
}

/** Two buttons, one form: signing first saves what is on the screen. */
export async function saveReport(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const { version } = await radiology.saveReport(actor, f("id"), {
      history: f("history"), technique: f("technique"), findings: f("findings"), impression: f("impression"), urgent: f("urgent") === "on", version: Number(f("version")), reason: f("reason"),
    });
    if (f("then") !== "sign") return "Draft saved. Not signed yet.";
    await radiology.signScanReport(actor, f("id"), version);
    return "Signed. The doctor can see it now.";
  });
}

export async function tell(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await recordNotice(actor, "radiology", f("id"), { toldName: f("toldName"), toldAt: f("toldAt"), readBack: f("readBack") === "on" })));
}

export async function addImage(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await radiology.addScanImage(actor, f("id"), form.get("file")); return "Picture added."; });
}

export async function removeImage(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await radiology.removeScanImage(actor, f("id"), f("imageId"), f("reason")); return "Picture removed."; });
}
