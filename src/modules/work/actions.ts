"use server";

import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";
import type { Actor } from "@/modules/access/service";

import { REQUEST_LABEL } from "./policy";
import * as work from "./service";

type Work = (actor: Actor, field: (name: string) => string) => Promise<string | void>;

async function change(form: FormData, run: Work) {
  const state = await runAction(form, run);
  revalidatePath("/", "layout");
  return state;
}

export async function requestService(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const request = await work.raiseRequest(actor, {
      serviceId: f("serviceId"), priority: f("priority"), key: f("key"), encounterId: f("encounterId"),
    });
    return request.status === "UNROUTED"
      ? `Request ${request.number} saved, but no department can perform it yet. An administrator has to set that up.`
      : `Request ${request.number} raised: ${REQUEST_LABEL[request.status].toLowerCase()}.`;
  });
}

export async function changeTask(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await work.changeTask(actor, f("id"), {
    step: f("step"), version: Number(f("version")), reason: f("reason"), outcome: f("outcome"), note: f("note"),
  })));
}

export async function tickDocument(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await work.tickDocument(actor, f("id"), f("documentId"))));
}

export async function assignTask(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await work.assignTask(actor, f("id"), f("userId"), Number(f("version")))));
}

export async function routeAgain(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await work.routeAgain(actor, f("id")); return "Routed."; });
}

export async function cancelUnrouted(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await work.cancelUnrouted(actor, f("id"))));
}
