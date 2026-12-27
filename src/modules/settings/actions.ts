"use server";

import { runAction, type ActionState } from "@/modules/access/action";
import { getHospitalTimezone } from "@/modules/organization/service";

import { startingFrom } from "./from";
import * as settings from "./service";
import * as templates from "./templates";

const place = (f: (name: string) => string) => ({ hospitalId: f("hospitalId") || null, branchId: f("branchId") || null });

export async function saveSetting(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    // A list is sent as several boxes, or as one box with a line for each entry.
    const typed = form.getAll("value").filter((v) => typeof v === "string").join("\n");
    const from = startingFrom(f("from"), await getHospitalTimezone(place(f)));
    await settings.saveSetting(actor, f("key"), place(f), typed, from);
    return from ? "Saved. It starts on that day." : "Saved. It applies from now.";
  });
}

export async function resetSetting(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await settings.resetSetting(actor, f("key"), place(f));
    return "The starting value applies again.";
  });
}

const template = (form: FormData, f: (name: string) => string) => ({
  name: f("name"), serviceCode: f("serviceCode"),
  content: Object.fromEntries([...form.entries()].flatMap(([k, v]) => (k.startsWith("part.") && typeof v === "string" ? [[k.slice(5), v]] : []))),
});

export async function createReportTemplate(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await templates.createReportTemplate(actor, f("hospitalId"), f("type"), template(form, f));
    return "Template added.";
  });
}

export async function updateReportTemplate(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await templates.updateReportTemplate(actor, f("id"), { ...template(form, f), isActive: f("isActive") === "on", version: Number(f("version")) })));
}

export async function savePrintTemplate(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    const { version } = await templates.savePrintTemplate(actor, f("hospitalId"), f("kind"), { header: f("header"), footer: f("footer") });
    return `Saved as version ${version}. Papers printed from now on use it.`;
  });
}

export async function setLogo(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => { await templates.setLogo(actor, f("hospitalId"), form.get("file")); return "Logo saved. Printed papers show it from now."; });
}
