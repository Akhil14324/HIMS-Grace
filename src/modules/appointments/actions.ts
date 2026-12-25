"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { runAction, type ActionState } from "@/modules/access/action";
import type { Actor } from "@/modules/access/service";

import * as availability from "./availability";
import * as appointments from "./service";

type Work = (actor: Actor, field: (name: string) => string) => Promise<string | void>;

/** Appointments also show on patient, queue, work and dashboard screens. */
async function change(form: FormData, work: Work) {
  const state = await runAction(form, work);
  revalidatePath("/", "layout");
  return state;
}

export async function book(_: ActionState, form: FormData) {
  let id: string | undefined;
  const state = await change(form, async (actor, f) => {
    id = (await appointments.bookAppointment(actor, {
      patientId: f("patientId"), departmentId: f("departmentId"), providerId: f("providerId"), date: f("date"),
      time: f("time"), reason: f("reason"), followUpOfId: f("followUpOfId"), requestKey: f("requestKey"),
    })).id;
  });
  if (id) redirect(`/appointments/${id}?booked=1`);
  return state;
}

export async function reschedule(_: ActionState, form: FormData) {
  let done = false;
  const state = await change(form, async (actor, f) => {
    await appointments.rescheduleAppointment(actor, f("id"), {
      providerId: f("providerId"), date: f("date"), time: f("time"), version: Number(f("version")),
    });
    done = true;
  });
  if (done) redirect(`/appointments/${form.get("id")}?moved=1`);
  return state;
}

export async function confirm(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await appointments.confirmAppointment(actor, f("id"))));
}

export async function cancel(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await appointments.cancelAppointment(actor, f("id"), f("reason"))));
}

export async function noShow(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await appointments.markNoShow(actor, f("id"))));
}

export async function addSession(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    await availability.addSchedule(actor, {
      departmentId: f("departmentId"), providerId: f("providerId"), weekdays: form.getAll("weekday").map(Number),
      start: f("start"), end: f("end"), breakStart: f("breakStart"), breakEnd: f("breakEnd"), slotMinutes: Number(f("slotMinutes")),
    });
    return "Session added.";
  });
}

export async function removeSession(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await availability.removeSchedule(actor, f("id"))));
}

export async function addLeave(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => {
    const affected = await availability.addLeave(actor, {
      branchId: f("branchId"), providerId: f("providerId"), fromDate: f("fromDate"), fromTime: f("fromTime"),
      toDate: f("toDate"), toTime: f("toTime"),
    });
    return affected
      ? `Absence recorded. ${affected} appointment(s) already fall in it and need to be rescheduled.`
      : "Absence recorded.";
  });
}

export async function cancelLeave(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await availability.cancelLeave(actor, { branchId: f("branchId"), leaveId: f("id") })));
}

export async function saveTokenRule(_: ActionState, form: FormData) {
  return change(form, async (actor, f) => void (await availability.saveQueueSetting(actor, {
    departmentId: f("departmentId"), prefix: f("prefix"), startNumber: Number(f("startNumber")),
  })));
}
