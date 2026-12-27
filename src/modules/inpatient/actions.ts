"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { runAction, type ActionState } from "@/modules/access/action";
import type { Actor } from "@/modules/access/service";

import * as ipd from "./service";

type Work = (actor: Actor, field: (name: string) => string) => Promise<string | void>;

async function change(form: FormData, work: Work) {
  const state = await runAction(form, work);
  revalidatePath("/ipd", "layout");
  revalidatePath("/icu");
  revalidatePath("/emergency", "layout");
  return state;
}
const above = "This bed type costs more than the payer agreed to. Tell the patient about the difference.";

export async function adviseAdmission(_: ActionState, form: FormData) {
  const state = await change(form, async (actor, f) => {
    await ipd.adviseAdmission(actor, { encounterId: f("encounterId"), reason: f("reason"), expectedDays: f("expectedDays"), bedTypeId: f("bedTypeId"), priority: f("priority") });
    return "Admission advised. The admission desk can see it.";
  });
  revalidatePath("/opd/encounters/[id]", "page");
  return state;
}

export async function cancelAdvice(_: ActionState, form: FormData) {
  const state = await change(form, async (actor, f) => { await ipd.cancelAdvice(actor, f("id"), { reason: f("reason"), version: Number(f("version")) }); return "Advice cancelled."; });
  revalidatePath("/opd/encounters/[id]", "page");
  return state;
}

export async function admit(_: ActionState, form: FormData) {
  let id = "";
  const state = await change(form, async (actor, f) => {
    ({ id } = await ipd.admit(actor, {
      patientId: f("patientId"), kind: f("kind"), departmentId: f("departmentId"), mainDoctorId: f("mainDoctorId"), secondDoctor: f("secondDoctor"), bedId: f("bedId"), diagnosis: f("diagnosis"),
      payerId: f("payerId"), coverageId: f("coverageId"), attendantName: f("attendantName"), attendantRelation: f("attendantRelation"), attendantPhone: f("attendantPhone"),
      expectedDischargeOn: f("expectedDischargeOn"), advance: { mode: f("mode"), amount: f("amount"), reference: f("reference") }, estimate: { amount: f("estimate"), details: f("estimateDetails") },
      requestKey: f("requestKey"),
    }));
  });
  if (id) redirect(`/ipd/admissions/${id}`);
  return state;
}

export async function setBedState(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await ipd.setBedState(actor, f("id"), f("state"), Number(f("version")))));
}
export async function reserveBed(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await ipd.reserveBed(actor, f("id"), { patientId: f("patientId"), hours: Number(f("hours")), version: Number(f("version")) }); return "Reserved."; });
}
export async function liftReservation(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await ipd.liftReservation(actor, f("id"), Number(f("version")))));
}

export async function transferBed(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const moved = await ipd.transferBed(actor, f("id"), { bedId: f("bedId"), reason: f("reason"), version: Number(f("version")) });
    return moved.above ? `Moved. ${above}` : "Moved. The old bed is being cleaned.";
  });
}
export async function changeDoctors(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await ipd.changeDoctors(actor, f("id"), { main: f("main"), second: f("second"), reason: f("reason"), version: Number(f("version")) }); return "Changed."; });
}
export async function changeDetails(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await ipd.changeDetails(actor, f("id"), {
    attendantName: f("attendantName"), attendantRelation: f("attendantRelation"), attendantPhone: f("attendantPhone"), expectedDischargeOn: f("expectedDischargeOn"), version: Number(f("version")),
  })));
}

export async function changePayer(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await ipd.changeAdmissionPayer(actor, f("id"), { payerId: f("payerId"), coverageId: f("coverageId") }); return "Changed from now on. Earlier charges stay as they were."; });
}
export async function addEstimate(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await ipd.addEstimate(actor, f("id"), { amount: f("amount"), details: f("details") })));
}
export async function payAdvance(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const [receipt] = await ipd.payAdvance(actor, f("id"), { tender: { mode: f("mode"), amount: f("amount"), reference: f("reference") }, key: f("key") });
    return `Saved. Receipt ${receipt.number}.`;
  });
}
export async function limitCredit(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await ipd.limitCredit(actor, f("id"), { amount: f("amount"), version: Number(f("version")) })));
}

export async function orderService(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const request = await ipd.orderService(actor, f("id"), { serviceId: f("serviceId"), priority: f("priority"), note: f("note"), orderedById: f("orderedById"), key: f("key"), cautionSeen: f("cautionSeen") === "on" });
    return request.status === "UNROUTED" ? `Request ${request.number} saved, but no department can perform it yet. An administrator has to set that up.` : `Request ${request.number} sent.`;
  });
}
export async function giveWardService(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await ipd.giveWardService(actor, f("id"), { serviceId: f("serviceId"), quantity: f("quantity"), key: f("key") })));
}
export async function recordDoctorVisit(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await ipd.recordDoctorVisit(actor, f("id"), { doctor: f("doctor"), kind: f("kind"), date: f("date"), again: f("again") === "on", key: f("key") })));
}
export async function cancelWardCharge(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await ipd.cancelWardCharge(actor, f("id"), { chargeId: f("chargeId"), reason: f("reason") }); return "Taken back."; });
}

export async function saveMedicoLegalCase(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const saved = await ipd.saveMedicoLegalCase(actor, f("visitId"), {
      injuries: f("injuries"), broughtBy: f("broughtBy"), policeStation: f("policeStation"), policeNumber: f("policeNumber"), informedDate: f("informedDate"), informedTime: f("informedTime"), version: Number(f("version")),
    });
    return `Saved as ${saved.number}.`;
  });
}

export async function cancelAdmission(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => { await ipd.cancelAdmission(actor, f("id"), { reason: f("reason"), version: Number(f("version")) }); return "Admission cancelled. The bed is being cleaned."; });
}
