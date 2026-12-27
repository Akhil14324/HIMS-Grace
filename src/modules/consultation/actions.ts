"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied, type Actor } from "@/modules/access/service";
import { timeIn } from "@/modules/appointments/policy";
import { addAllergy as recordAllergy, addCondition as recordCondition, recordNoKnownAllergies } from "@/modules/patients/service";
import { readRows } from "@/modules/prescribing/policy";
import { startConsultation as start } from "@/modules/queue/service";
import { vitalsText } from "@/modules/vitals/policy";

import { asNote } from "./policy";
import * as consultation from "./service";

const screen = (id: string) => `/opd/encounters/${id}`;
const isId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

type Work = (actor: Actor, field: (name: string) => string) => Promise<string | void>;

/** Refreshes this consultation and the day's list, not the whole application. */
async function change(form: FormData, work: Work) {
  const state = await runAction(form, work);
  const id = form.get("encounterId");
  if (typeof id === "string" && isId(id)) revalidatePath(screen(id));
  revalidatePath("/opd");
  return state;
}

export async function startConsultation(_: ActionState, form: FormData) {
  let id = "";
  const state = await change(form, async (actor, f) => {
    await start(actor, f("encounterId"));
    id = f("encounterId");
  });
  if (id) redirect(screen(id));
  return state;
}

export interface SaveState extends ActionState {
  /** Set after a save; the next one starts from these versions. */
  noteVersion?: number;
  medicinesVersion?: number;
  savedAt?: string;
}

function read(f: (name: string) => string): consultation.ConsultationInput {
  let note: unknown;
  try {
    note = JSON.parse(f("note"));
  } catch { /* Said below. */ }
  const medicines = readRows(f("medicines"));
  if (!note || !medicines) throw new Invalid("The note could not be read. Reload the page and try again.");
  return { note: asNote(note), noteVersion: Number(f("noteVersion")) || 0, medicines, medicinesVersion: Number(f("medicinesVersion")) || 0 };
}

export async function saveConsultation(form: FormData): Promise<SaveState> {
  let saved: consultation.Saved | undefined;
  // Nothing on the page changes but the time of saving, so nothing is refreshed.
  const state = await runAction(form, async (actor, f) => { saved = await consultation.saveConsultation(actor, f("encounterId"), read(f)); });
  const zone = form.get("zone");
  return saved
    ? { noteVersion: saved.noteVersion, medicinesVersion: saved.medicinesVersion, savedAt: timeIn(saved.at, typeof zone === "string" && zone ? zone : "Asia/Kolkata") }
    : state;
}

export async function completeConsultation(form: FormData): Promise<ActionState> {
  return change(form, async (actor, f) => {
    const issued = await consultation.finishConsultation(actor, f("encounterId"), read(f), f("finishVisit") === "on");
    return issued ? `Completed. Prescription ${issued.number} issued.` : "Completed.";
  });
}

/** Corrects a signed note, or signs a draft left from an earlier day. */
export async function correctNote(form: FormData): Promise<ActionState> {
  const state = await change(form, async (actor, f) => {
    const { note, noteVersion } = read(f);
    if (f("mode") === "sign") {
      await consultation.signNote(actor, f("encounterId"), { note, version: noteVersion });
      return "Signed.";
    }
    await consultation.correctNote(actor, f("encounterId"), { note, reason: f("reason"), number: noteVersion });
    return "Corrected.";
  });
  const id = form.get("encounterId");
  if (typeof id === "string" && isId(id)) revalidatePath(`/clinical/notes/${id}`);
  revalidatePath("/clinical");
  return state;
}

export async function addAllergy(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await recordAllergy(actor, f("patientId"), { substance: f("substance"), reaction: f("reaction"), severity: f("severity") })));
}

export async function noKnownAllergies(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await recordNoKnownAllergies(actor, f("patientId"))));
}

export async function addCondition(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await recordCondition(actor, f("patientId"), f("description"), f("kind"))));
}

export async function findCodes(query: string) {
  const actor = await requireActor();
  return typeof query === "string" ? consultation.suggestCodes(actor, query.slice(0, 80)) : [];
}

/** An earlier visit, read beside the note without leaving it. */
export async function openEarlier(encounterId: string) {
  const note = await consultation.readNote(await requireActor(), encounterId);
  if (!note) return null;
  return {
    note: note.signed[0]?.note ?? null, signedBy: note.signed[0]?.signedBy ?? null, diagnoses: note.diagnoses.map((d) => [d.description, d.icdCode].filter(Boolean).join(" · ")),
    medicines: note.prescriptions.flatMap((p) => p.lines).map((l) => ({
      id: l.id, text: [l.medicineName, l.dose, l.timing, l.days && `${l.days} days`, l.food].filter(Boolean).join(", "), stopped: !!l.stoppedAt,
    })),
    vitals: note.vitals[0] ? vitalsText(note.vitals[0]) : null,
  };
}
export type EarlierNote = NonNullable<Awaited<ReturnType<typeof openEarlier>>>;

export async function copyPrevious(encounterId: string): Promise<{ copied?: Awaited<ReturnType<typeof consultation.previousNote>>; error?: string }> {
  const actor = await requireActor();
  try {
    return { copied: await consultation.previousNote(actor, encounterId) };
  } catch (error) {
    if (error instanceof Invalid || error instanceof AccessDenied) return { error: error.message };
    throw error;
  }
}
