"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { runAction, type ActionState } from "@/modules/access/action";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied, type Actor } from "@/modules/access/service";

import * as claims from "./claims";
import * as desk from "./desk";
import * as billing from "./service";
import { findBilling, type Hit } from "./views";

type Work = (actor: Actor, field: (name: string) => string) => Promise<string | void>;

async function change(form: FormData, work: Work) {
  const state = await runAction(form, work);
  revalidatePath("/billing", "layout");
  revalidatePath("/insurance");
  return state;
}

/** Rows of mode, amount and reference; empty ones are left out. */
function tendersOf(form: FormData): billing.Tender[] {
  const all = (name: string) => form.getAll(name).map((v) => (typeof v === "string" ? v : ""));
  const [modes, amounts, references] = [all("mode"), all("amount"), all("reference")];
  return amounts.map((amount, i) => ({ amount: amount.trim(), mode: modes[i] ?? "", reference: references[i] ?? "" })).filter((t) => t.amount);
}

const flag = (form: FormData, name: string) => form.get(name) === "on";
const about = (error: unknown) => {
  if (error instanceof Invalid || error instanceof AccessDenied) return error.message;
  throw error;
};

// ───── The counter ─────

export async function quote(input: Parameters<typeof desk.quoteVisit>[1]): Promise<desk.Quote | { error: string }> {
  const actor = await requireActor();
  try { return await desk.quoteVisit(actor, input); } catch (error) { return { error: about(error) }; }
}

export async function saveVisit(_: ActionState, form: FormData): Promise<ActionState> {
  let saved: desk.SavedVisit | undefined;
  const state = await change(form, async (actor, f) => {
    saved = await desk.saveVisit(actor, {
      patientId: f("patientId"), appointmentId: f("appointmentId") || undefined, departmentId: f("departmentId"), providerId: f("providerId"), type: f("type"), kind: f("kind"),
      caseType: f("caseType"), reason: f("reason"), origin: f("origin"), referrerId: f("referrerId"), isConfidential: flag(form, "isConfidential"),
      payerId: f("payerId"), coverageId: f("coverageId"), tenders: tendersOf(form), concession: f("concession"), due: f("due"), approvalReason: f("approvalReason"),
      payLater: flag(form, "payLater"), requestKey: f("requestKey"),
    });
  });
  if (!saved) return state;
  revalidatePath("/appointments", "layout");
  if (saved.billId) redirect(`/print/billing/bill/${saved.billId}?card=1`);
  redirect(`/billing/accounts/${saved.accountId}?saved=${saved.already ? "already" : (saved.waiting ?? "").toLowerCase()}`);
}

export async function search(query: string): Promise<Hit[]> {
  return typeof query === "string" ? findBilling(await requireActor(), query) : [];
}

// ───── An account ─────

export async function billNow(_: ActionState, form: FormData): Promise<ActionState> {
  let billId: string | undefined;
  const state = await change(form, async (actor, f) => {
    const result = await desk.billNow(actor, f("accountId"), { tenders: tendersOf(form), chargeIds: form.getAll("chargeId").map(String), requestKey: f("requestKey") });
    billId = result.bill.id;
  });
  if (billId) redirect(`/print/billing/bill/${billId}`);
  return state;
}

export async function collectDue(_: ActionState, form: FormData): Promise<ActionState> {
  let id: string | undefined;
  const state = await change(form, async (actor, f) => {
    id = (await desk.collectDue(actor, f("accountId"), { tenders: tendersOf(form), requestKey: f("requestKey") }))[0].id;
  });
  if (id) redirect(`/print/billing/receipt/${id}`);
  return state;
}

export async function takeAdvance(_: ActionState, form: FormData): Promise<ActionState> {
  let id: string | undefined;
  const state = await change(form, async (actor, f) => {
    id = (await billing.payAccount(actor, f("accountId"), { tenders: tendersOf(form), kind: "ADVANCE", requestKey: f("requestKey") }))[0].id;
  });
  if (id) redirect(`/print/billing/receipt/${id}`);
  return state;
}

export async function findServices(accountId: string, query: string): Promise<Awaited<ReturnType<typeof desk.findServices>>> {
  return typeof query === "string" ? desk.findServices(await requireActor(), accountId, query) : [];
}

export async function addService(_: ActionState, form: FormData) {
  return change(form, (actor, f) => desk.addService(actor, f("accountId"), {
    serviceId: f("serviceId"), quantity: f("quantity"), unitPrice: f("unitPrice"), discount: f("discount"), requestKey: f("requestKey"),
  }));
}

export async function orderPackage(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    await desk.orderPackage(actor, f("accountId"), { packageId: f("packageId"), requestKey: f("requestKey") });
    return "Package added. Its tests are with their departments.";
  });
}

export async function changePayer(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    await billing.changePayer(actor, f("accountId"), { payerId: f("payerId"), coverageId: f("coverageId") || null });
    return "Saved. It applies to charges made from now on.";
  });
}

export async function requestApproval(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const kind = (["CONCESSION", "DUE", "REFUND", "CREDIT_LIMIT"] as const).find((k) => k === f("kind"));
    if (!kind) throw new Invalid("Choose what to ask for.");
    const made = await billing.requestApproval(actor, { kind, accountId: f("accountId"), amount: f("amount"), reason: f("reason"), billId: f("billId") || null, requestKey: f("requestKey") });
    return `Request ${made.number} sent to the approver.`;
  });
}

export async function requestCancellation(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const lines = Object.fromEntries(form.getAll("chargeId").map((id) => [String(id), f(`quantity:${id}`)]));
    const made = await desk.requestCancellation(actor, f("accountId"), { lines, reason: f("reason"), requestKey: f("requestKey") });
    return `Request ${made.number} sent to the approver. Nothing is cancelled until it is approved.`;
  });
}

export async function giveEstimate(_: ActionState, form: FormData): Promise<ActionState> {
  let id: string | undefined;
  const state = await change(form, async (actor, f) => {
    id = (await desk.giveEstimate(actor, f("accountId"), { packageId: f("packageId"), amount: f("amount"), details: f("details"), requestKey: f("requestKey") })).id;
  });
  if (id) redirect(`/print/billing/estimate/${id}`);
  return state;
}

// ───── Approvals ─────

export async function decide(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const approve = f("decision") === "approve";
    await billing.decideApproval(actor, f("id"), { approve, note: f("note"), version: Number(f("version")) });
    return approve ? "Approved." : "Refused.";
  });
}

export async function withdraw(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await billing.withdrawApproval(actor, f("id"), Number(f("version"))); return "Withdrawn."; });
}

export async function payRefund(_: ActionState, form: FormData): Promise<ActionState> {
  let id: string | undefined;
  const state = await change(form, async (actor, f) => {
    id = (await billing.payRefund(actor, f("id"), { mode: f("mode"), reference: f("reference"), requestKey: f("requestKey") })).id;
  });
  if (id) redirect(`/print/billing/receipt/${id}`);
  return state;
}

// ───── Cash ─────

export async function openCounter(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await billing.startCounter(actor, { branchId: f("branchId"), counter: f("counter"), openingCash: f("openingCash") }); return "Counter open."; });
}

export async function closeCounter(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const closed = await billing.closeCounter(actor, f("id"), { countedCash: f("countedCash"), handedTo: f("handedTo"), note: f("note"), version: Number(f("version")) });
    const difference = closed.countedCash!.minus(closed.expectedCash!);
    return difference.isZero() ? "Counter closed. The cash agrees." : `Counter closed, ₹${difference.abs().toFixed(2)} ${difference.lt(0) ? "short" : "over"}.`;
  });
}

export async function addCashEntry(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    await billing.addCashEntry(actor, {
      branchId: f("branchId"), isIncome: f("direction") === "in", category: f("category"), personName: f("personName"), amount: f("amount"), reason: f("reason"), requestKey: f("requestKey"),
    });
  });
}

// ───── Claims ─────

export async function requestPreauth(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => `Claim ${(await claims.requestPreauth(actor, f("accountId"), { amount: f("amount"), note: f("note"), requestKey: f("requestKey") })).number} started.`);
}

export async function moveClaim(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await claims.moveClaim(actor, f("id"), {
    step: f("step"), version: Number(f("version")), amount: f("amount"), approvalNumber: f("approvalNumber"), note: f("note"),
  })));
}

export async function askForMore(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await claims.askForMore(actor, f("id"), { amount: f("amount"), reason: f("reason"), requestKey: f("requestKey") }); return "Recorded. Enter the payer's answer when it comes."; });
}

export async function answerMore(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await claims.answerMore(actor, f("id"), {
    approved: f("answer") === "approved", amount: f("amount"), approvalNumber: f("approvalNumber"), note: f("note"), version: Number(f("version")),
  })));
}

export async function postSettlement(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await claims.postSettlement(actor, f("id"), { mode: f("mode"), reference: f("reference") }); return "The payer's payment is recorded."; });
}

export async function moveToPatient(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    await claims.moveToPatient(actor, f("accountId"), { payerId: f("payerId"), amount: f("amount"), reason: f("reason"), requestKey: f("requestKey") });
    return "The patient owes it now. It is on a bill of its own and among the dues.";
  });
}
