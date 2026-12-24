"use server";

import { runAction, type ActionState } from "@/modules/access/action";

import * as catalogue from "./service";

export async function createService(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await catalogue.createService(actor, { code: f("code"), name: f("name"), moduleId: f("moduleId"), category: f("category") });
    return "Service added.";
  });
}

export async function setServiceActive(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await catalogue.setServiceActive(actor, f("id"), f("active") === "true")));
}

export async function setDepartmentModule(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) =>
    void (await catalogue.setDepartmentModule(actor, f("departmentId"), f("moduleId"), f("enabled") === "true")));
}

export async function addDepartmentService(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await catalogue.addDepartmentService(actor, f("departmentId"), f("serviceId"))));
}

export async function removeDepartmentService(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await catalogue.removeDepartmentService(actor, f("id"))));
}

export async function renameService(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await catalogue.renameService(actor, f("id"), f("name"))));
}

export async function setModuleActive(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await catalogue.setModuleActive(actor, f("id"), f("active") === "true")));
}
