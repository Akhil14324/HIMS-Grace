"use server";

import { runAction, type ActionState } from "@/modules/access/action";

import * as beds from "./beds";
import * as org from "./service";

export async function createHospital(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await org.createHospital(actor, { code: f("code"), name: f("name") })));
}

export async function setHospitalActive(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await org.setHospitalActive(actor, f("id"), f("active") === "true")));
}

export async function createBranch(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) =>
    void (await org.createBranch(actor, { hospitalId: f("hospitalId"), code: f("code"), name: f("name") })));
}

export async function setBranchActive(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await org.setBranchActive(actor, f("id"), f("active") === "true")));
}

export async function createLocation(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) =>
    void (await org.createLocation(actor, { branchId: f("branchId"), type: f("type"), code: f("code"), name: f("name") })));
}

export async function setLocationActive(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await org.setLocationActive(actor, f("id"), f("active") === "true")));
}

export async function createDepartment(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await org.createDepartment(actor, { branchId: f("branchId"), code: f("code"), name: f("name"), type: f("type") });
    return "Department added.";
  });
}

export async function renameDepartment(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await org.renameDepartment(actor, f("id"), f("name"), Number(f("version")))));
}

export async function setDepartmentActive(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await org.setDepartmentActive(actor, f("id"), f("active") === "true")));
}

export async function createTeam(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) =>
    void (await org.createTeam(actor, { departmentId: f("departmentId"), code: f("code"), name: f("name") })));
}

export async function addTeamMember(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await org.addTeamMember(actor, f("teamId"), f("employeeId"))));
}

export async function endTeamMember(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await org.endTeamMember(actor, f("id"))));
}

export async function renameHospital(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await org.renameHospital(actor, f("id"), f("name"))));
}

export async function renameBranch(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await org.renameBranch(actor, f("id"), f("name"))));
}

export async function renameLocation(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await org.renameLocation(actor, f("id"), f("name"))));
}

export async function renameTeam(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await org.renameTeam(actor, f("id"), f("name"))));
}

export async function setTeamActive(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await org.setTeamActive(actor, f("id"), f("active") === "true")));
}

export async function updateBranchDetails(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await org.updateBranchDetails(actor, f("id"), { address: f("address"), phone: f("phone"), gstin: f("gstin") })));
}

export async function createBedType(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await beds.createBedType(actor, { hospitalId: f("hospitalId"), code: f("code"), name: f("name"), isCritical: f("isCritical") === "on" });
    return "Bed type added.";
  });
}

export async function updateBedType(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await beds.updateBedType(actor, f("id"), {
    name: f("name"), isCritical: f("isCritical") === "on", isActive: f("isActive") === "on", version: Number(f("version")),
  })));
}

export async function setBedCharge(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await beds.setBedCharge(actor, f("bedTypeId"), f("serviceCode"), f("active") === "true")));
}

export async function createBed(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await beds.createBed(actor, { branchId: f("branchId"), code: f("code"), locationId: f("locationId"), bedTypeId: f("bedTypeId") });
    return "Bed added.";
  });
}

export async function updateBed(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await beds.updateBed(actor, f("id"), {
    locationId: f("locationId"), bedTypeId: f("bedTypeId"), isActive: f("isActive") === "on", version: Number(f("version")),
  })));
}
