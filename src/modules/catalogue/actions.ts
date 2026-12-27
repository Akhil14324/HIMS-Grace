"use server";

import { runAction, type ActionState } from "@/modules/access/action";

import * as medicines from "./medicines";
import * as routes from "./routes";
import * as catalogue from "./service";
import * as surgeries from "./surgeries";
import * as tests from "./tests";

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

export async function addRoute(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    const rows = Array.from({ length: routes.MAX_STEPS }, (_, i) => ({
      serviceId: f(`service${i + 1}`), after: f(`after${i + 1}`), optional: f(`need${i + 1}`) === "optional",
      insuredOnly: f(`need${i + 1}`) === "insured", dueWithinMinutes: f(`due${i + 1}`),
    }));
    // Unused rows at the end are dropped; a gap in the middle is reported.
    const last = rows.findLastIndex((r) => r.serviceId);
    await routes.addRoute(actor, {
      branchId: f("branchId"), serviceId: f("serviceId"), visitType: f("visitType"), priority: f("priority"), steps: rows.slice(0, last + 1),
    });
    return "Route added.";
  });
}

export async function switchOffRoute(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await routes.switchOffRoute(actor, f("id"))));
}

export async function updateServiceBilling(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await catalogue.updateServiceBilling(actor, f("id"), {
    billHeading: f("billHeading"), taxPercent: f("taxPercent"), minutes: f("minutes"), priceEditable: f("priceEditable") === "on", quantityEditable: f("quantityEditable") === "on",
  })));
}

type Field = (name: string) => string;

export async function saveTestSetup(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await tests.saveTestSetup(actor, f("serviceId"), {
    sampleType: f("sampleType"), container: f("container"), volume: f("volume"), instructions: f("instructions"), outsideLab: f("outsideLab"),
  })));
}

const line = (f: Field) => ({ name: f("name"), unit: f("unit"), kind: f("kind"), choices: f("choices"), secondUnit: f("secondUnit"), secondFactor: f("secondFactor"), rank: f("rank") });

export async function addTestLine(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await tests.addTestLine(actor, f("serviceId"), line(f));
    return "Line added.";
  });
}

export async function updateTestLine(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await tests.updateTestLine(actor, f("id"), { ...line(f), isActive: f("isActive") === "on", version: Number(f("version")) })));
}

export async function addRange(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await tests.addRange(actor, f("parameterId"), {
      sex: f("sex"), from: f("from"), fromUnit: f("fromUnit"), to: f("to"), toUnit: f("toUnit"), low: f("low"), high: f("high"),
      criticalLow: f("criticalLow"), criticalHigh: f("criticalHigh"), textValue: f("textValue"),
    });
    return "Range added.";
  });
}

export async function endRange(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await tests.endRange(actor, f("id"))));
}

export async function addCode(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await medicines.addCode(actor, { code: f("code"), description: f("description") });
    return "Code added.";
  });
}

export async function updateCode(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await medicines.updateCode(actor, f("id"), { description: f("description"), isActive: f("isActive") === "on" })));
}

export async function addInteraction(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await medicines.addInteraction(actor, { a: f("a"), b: f("b"), level: f("level"), note: f("note") });
    return "Added.";
  });
}

export async function updateInteraction(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await medicines.updateInteraction(actor, f("id"), {
    level: f("level"), note: f("note"), isActive: f("isActive") === "on", version: Number(f("version")),
  })));
}

export async function setPrescriber(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await medicines.setPrescriber(actor, { itemId: f("itemId"), userId: f("userId"), allowed: f("allowed") === "true" })));
}

const surgery = (f: Field) => ({ name: f("name"), minutes: f("minutes"), anaesthesia: f("anaesthesia") });

export async function addSurgery(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await surgeries.addSurgery(actor, { ...surgery(f), code: f("code") });
    return "Surgery added. Set its price next.";
  });
}

export async function updateSurgery(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await surgeries.updateSurgery(actor, f("serviceId"), { ...surgery(f), isActive: f("isActive") === "on", version: Number(f("version")) })));
}
