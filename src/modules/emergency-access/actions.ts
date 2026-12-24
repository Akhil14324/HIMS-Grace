"use server";

import { revalidatePath } from "next/cache";

import { requireActor } from "@/modules/access/current";
import { AccessDenied, type Actor } from "@/modules/access/service";

import * as emergency from "./service";

export interface FormState {
  error?: string;
}

const field = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

async function run(work: (actor: Actor) => Promise<emergency.Result>): Promise<FormState> {
  const actor = await requireActor();
  try {
    const result = await work(actor);
    if (!result.ok) return { error: result.error };
  } catch (error) {
    if (error instanceof AccessDenied) return { error: error.message };
    throw error;
  }
  revalidatePath("/emergency-access");
  return {};
}

export async function invokeAction(_: FormState, form: FormData): Promise<FormState> {
  return run((actor) => emergency.invokeEmergencyAccess(actor, field(form, "uhid"), field(form, "reason")));
}

export async function endAction(_: FormState, form: FormData): Promise<FormState> {
  return run((actor) => emergency.endEmergencyAccess(actor, field(form, "id")));
}

export async function reviewAction(_: FormState, form: FormData): Promise<FormState> {
  const outcome = field(form, "outcome") === "JUSTIFIED" ? "JUSTIFIED" : "NOT_JUSTIFIED";
  return run((actor) => emergency.reviewEmergencyAccess(actor, field(form, "id"), outcome, field(form, "note")));
}
