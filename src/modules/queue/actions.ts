"use server";

import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";
import type { Actor } from "@/modules/access/service";
import { addEncounter, completeVisit } from "@/modules/care/service";

import { closeEarlier } from "./earlier";
import * as queue from "./service";

type Work = (actor: Actor, field: (name: string) => string) => Promise<string | void>;

async function change(form: FormData, work: Work) {
  const state = await runAction(form, work);
  revalidatePath("/", "layout");
  return state;
}

const told = (t: queue.Ticket) =>
  `${t.already ? "Already in the queue" : "Checked in"}. Token ${t.token}, visit ${t.visitNumber}.`;

export async function checkIn(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => told(await queue.checkIn(actor, f("id"))));
}

export async function walkIn(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => told(await queue.walkIn(actor, {
    patientId: f("patientId"), departmentId: f("departmentId"), providerId: f("providerId"), type: f("type"),
  })));
}

export async function closeFromEarlier(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await closeEarlier(actor, f("kind"), f("id"), f("outcome"), f("reason"))));
}

export async function queueStep(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await queue.queueAction(actor, f("id"), f("step"), Number(f("version")), f("reason"))));
}

export async function callNext(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => `Called ${await queue.callNext(actor, f("departmentId"), f("providerId"))}.`);
}

export async function setPriority(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await queue.setPriority(actor, f("id"), f("priority"), Number(f("version")))));
}

export async function startConsultation(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await queue.startConsultation(actor, f("id"))));
}

export async function completeConsultation(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await queue.completeConsultation(actor, f("id"), f("finishVisit") === "on")));
}

export async function takeOver(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await queue.takeOverEncounter(actor, f("id"), f("reason"))));
}

export async function cancelEncounter(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await queue.cancelEncounter(actor, f("id"), f("reason"))));
}

export async function newEncounter(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const created = await addEncounter(actor, f("visitId"), f("departmentId"));
    return `Encounter ${created.encounterNumber} added.`;
  });
}

export async function finishVisit(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await completeVisit(actor, f("id"))));
}
