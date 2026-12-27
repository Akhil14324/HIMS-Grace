"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";

import * as referrals from "./service";

export async function sendReferral(_: ActionState, form: FormData) {
  const state = await runAction(form, async (actor, f) => {
    const sent = await referrals.sendReferral(actor, {
      encounterId: f("encounterId"), toDepartmentId: f("toDepartmentId"), toDoctorId: f("toDoctorId"), reason: f("reason"), notes: f("notes"), urgency: f("urgency"),
      recordIds: form.getAll("recordId").filter((v): v is string => typeof v === "string"), requestKey: f("requestKey"),
    });
    return `Referral ${sent.number} sent.`;
  });
  const id = form.get("encounterId");
  if (typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)) revalidatePath(`/opd/encounters/${id}`);
  return state;
}

export async function answerReferral(_: ActionState, form: FormData) {
  let opened: string | null = null;
  const state = await runAction(form, async (actor, f) => {
    opened = (await referrals.answerReferral(actor, f("id"), { accept: f("answer") === "accept", note: f("note") })).encounterId;
    return "Declined.";
  });
  revalidatePath("/clinical");
  revalidatePath("/opd");
  if (opened) redirect(`/opd/encounters/${opened}`);
  return state;
}
