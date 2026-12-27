"use server";

import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";
import { requireActor } from "@/modules/access/current";

import { VITAL_KEYS, vitalsText } from "./policy";
import * as vitals from "./service";

/** The form names its place: encounterId, admissionId or surgeryBookingId, and the page to refresh. */
export async function recordVitals(_: ActionState, form: FormData) {
  const state = await runAction(form, async (actor, f) => {
    const place = { encounterId: f("encounterId") || undefined, admissionId: f("admissionId") || undefined, surgeryBookingId: f("surgeryBookingId") || undefined };
    await vitals.recordVitals(actor, place, Object.fromEntries([...VITAL_KEYS, "cardiacRhythm" as const, "note" as const].map((k) => [k, f(k)])));
    return "Vitals saved.";
  });
  refresh(form);
  return state;
}

export async function withdrawVitals(_: ActionState, form: FormData) {
  const state = await runAction(form, async (actor, f) => { await vitals.withdrawVitals(actor, f("id"), f("reason")); return "Marked as an error."; });
  refresh(form);
  return state;
}

function refresh(form: FormData) {
  const path = form.get("path");
  if (typeof path === "string" && /^\/[a-z0-9/-]+$/i.test(path)) revalidatePath(path);
  revalidatePath("/opd");
}

/** Earlier readings of a patient, asked for on a click. */
export async function earlierVitals(patientId: string) {
  const rows = await vitals.vitalsOf(await requireActor(), { patientId, withErrors: true, take: 30 });
  return rows.map((r) => ({ id: r.id, at: r.recordedAt.toISOString(), by: r.by, text: vitalsText(r), note: r.note, error: r.status === "ENTERED_IN_ERROR" ? r.errorReason : null }));
}
