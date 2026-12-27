"use server";

import { runAction, type ActionState } from "@/modules/access/action";

import * as users from "./service";

const shown = (password: string) => `One-time password: ${password} — shown only now. Give it to the person privately.`;

export async function createUser(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    const { password } = await users.createUser(actor, { employeeId: f("employeeId"), name: f("name"), email: f("email") });
    return `Account created. ${shown(password)}`;
  });
}

export async function resetPassword(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => shown(await users.resetPassword(actor, f("id"))));
}

export async function setTemporaryPassword(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await users.resetPassword(actor, f("id"), f("password"));
    return "Temporary password set. They must change it when they next sign in.";
  });
}

export async function updateContact(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await users.updateContact(actor, f("id"), { employeeId: f("employeeId"), email: f("email"), phone: f("phone") })));
}

export async function updateDoctorProfile(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await users.updateDoctorProfile(actor, f("id"), {
    registrationNumber: f("registrationNumber"), qualification: f("qualification"), speciality: f("speciality"), version: Number(f("version")),
  })));
}

export async function resetSecondStep(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await users.resetSecondStep(actor, f("id"))));
}

export async function setUserActive(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await users.setUserActive(actor, f("id"), f("active") === "true")));
}

export async function assignRole(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    const { pendingApproval } = await users.assignRole(actor, f("userId"), {
      roleCode: f("roleCode"), hospitalId: f("hospitalId"), branchId: f("branchId"), departmentId: f("departmentId"),
    });
    return pendingApproval ? "Requested. A second administrator has to approve this role." : "Role assigned.";
  });
}

export async function revokeRole(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await users.revokeRole(actor, f("id"))));
}

export async function approveRole(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await users.approveRole(actor, f("id"))));
}

export async function updateUser(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await users.updateUser(actor, f("id"), { name: f("name") })));
}

export async function setSignature(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => { await users.setSignature(actor, f("id"), form.get("file")); return "Signature saved. Papers signed from now on show it."; });
}
