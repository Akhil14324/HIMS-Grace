"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import type { Actor } from "@/modules/access/service";

import * as work from "./service";

type Work = (actor: Actor, field: (name: string) => string) => Promise<string | void>;

async function change(form: FormData, run: Work) {
  const state = await runAction(form, run);
  revalidatePath("/", "layout");
  return state;
}

export interface OrderState extends ActionState {
  /** For the next order, once this one is sent. */
  nextKey?: string;
  /** The same test was asked for lately: the person may send it anyway. */
  repeated?: boolean;
  /** There is a warning before a scan: the person may go on after reading it. */
  caution?: boolean;
}

/** Sends the tests chosen on the order form, all at once. `items` is a JSON list. */
export async function sendOrders(form: FormData): Promise<OrderState> {
  let nextKey: string | undefined;
  let repeated = false, caution = false;
  const state = await runAction(form, async (actor, f) => {
    let items: unknown;
    try {
      items = JSON.parse(f("items"));
    } catch { /* Said below. */ }
    if (!Array.isArray(items)) throw new Invalid("Reload the page and try again.");
    try {
      const sent = await work.raiseRequests(actor, {
        encounterId: f("encounterId"), key: f("key"), orderedById: f("orderedById") || undefined, repeatAnyway: f("repeatAnyway") === "on", cautionSeen: f("cautionSeen") === "on",
        items: items.map((i: Record<string, unknown>) => ({ serviceId: String(i.serviceId ?? ""), priority: f("priority"), note: f("note"), quantity: Number(i.quantity) })),
      });
      nextKey = randomUUID();
      const waiting = sent.filter((r) => r.status === "UNROUTED").map((r) => r.number);
      const said = sent.length === 1 ? `Request ${sent[0].number} raised.` : `${sent.length} requests raised: ${sent.map((r) => r.number).join(", ")}.`;
      return waiting.length ? `${said} No department can perform ${waiting.join(", ")} yet. An administrator has to set that up.` : said;
    } catch (error) {
      // An answer already given stays on the form while the other question is asked.
      repeated = error instanceof work.AskedBefore || f("repeatAnyway") === "on";
      caution = error instanceof work.ScanCaution || f("cautionSeen") === "on";
      throw error;
    }
  });
  const id = form.get("encounterId");
  if (typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)) revalidatePath(`/opd/encounters/${id}`);
  return { ...state, nextKey, repeated, caution };
}

/** For the order form, while typing. */
export async function findTests(input: { encounterId: string; query: string; group: string }) {
  const actor = await requireActor();
  return typeof input?.query === "string" ? work.findTests(actor, { ...input, query: input.query.slice(0, 80) }) : [];
}
export type TestHit = Awaited<ReturnType<typeof findTests>>[number];

export async function cancelRequest(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await work.cancelRequest(actor, f("id"), f("reason")); return "Cancelled."; });
}

export async function confirmOrders(_: ActionState, form: FormData) {
  return change(form, async (actor) => {
    const count = await work.confirmOrders(actor, form.getAll("id").filter((v): v is string => typeof v === "string"));
    return `${count} confirmed.`;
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
