"use server";

import { runAction, type ActionState } from "@/modules/access/action";
import * as roles from "@/modules/access/roles";

export async function setRolePermissions(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await roles.setRolePermissions(actor, f("code"), form.getAll("cell").filter((c) => typeof c === "string"), Number(f("version")));
    return "Saved. It applies at once to everyone with this role.";
  });
}

export async function resetRolePermissions(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await roles.resetRolePermissions(actor, f("code"), Number(f("version")));
    return "The starting permissions apply again.";
  });
}
