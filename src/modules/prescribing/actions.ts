"use server";

import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied } from "@/modules/access/service";

import { readRows, type MedicineLine, type Warning } from "./policy";
import * as prescribing from "./service";

export async function findMedicines(query: string): Promise<prescribing.MedicineHit[]> {
  const actor = await requireActor();
  return typeof query === "string" ? prescribing.searchMedicines(actor, query.slice(0, 80)) : [];
}

/** Warnings for the rows being written. An unfinished row is not an error here. */
export async function checkLines(place: prescribing.PrescribingPlace, lines: MedicineLine[], replacing?: string): Promise<{ warnings: Warning[]; error?: string }> {
  const actor = await requireActor();
  try {
    return { warnings: await prescribing.checkMedicines(actor, place, lines, replacing) };
  } catch (error) {
    if (error instanceof Invalid || error instanceof AccessDenied) return { warnings: [], error: error.message };
    throw error;
  }
}

function refresh(form: FormData) {
  const path = form.get("path");
  if (typeof path === "string" && /^\/[a-z0-9/-]+$/i.test(path)) revalidatePath(path);
}

/** Issues a new prescription, or one in place of `replaces`. Used by a consultation and by a ward. */
export async function issue(_: ActionState, form: FormData) {
  const state = await runAction(form, async (actor, f) => {
    const lines = readRows(f("lines"));
    if (!lines) throw new Invalid("The medicines could not be read. Reload the page and try again.");
    const made = f("replaces")
      ? await prescribing.replacePrescription(actor, f("replaces"), { lines, reason: f("reason") })
      : await prescribing.issuePrescription(actor, { encounterId: f("encounterId") || undefined, admissionId: f("admissionId") || undefined }, { lines, version: Number(f("version")) });
    return `Prescription ${made.number} issued.`;
  });
  refresh(form);
  return state;
}

export async function stopMedicine(_: ActionState, form: FormData) {
  const state = await runAction(form, async (actor, f) => { await prescribing.stopLine(actor, f("lineId"), f("reason")); return "Stopped."; });
  refresh(form);
  return state;
}
