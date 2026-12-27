"use server";

import { runAction, type ActionState } from "@/modules/access/action";

import * as admin from "./admin";
import { MAX_BYTES, runImport, type ImportResult } from "./import";
import * as payers from "./payers";

type Field = (name: string) => string;
const on = (f: Field, name: string) => f(name) === "on";

export async function createPriceList(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await admin.createPriceList(actor, { hospitalId: f("hospitalId"), code: f("code"), name: f("name") });
    return "Price list added.";
  });
}

export async function updatePriceList(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await admin.updatePriceList(actor, f("id"), { name: f("name"), isActive: on(f, "isActive") })));
}

export async function setPrice(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await admin.setPrice(actor, { listId: f("listId"), branchId: f("branchId"), thingId: f("thingId"), amount: f("amount"), from: f("from") });
    return "Price saved. Earlier bills keep the old price.";
  });
}

export async function endPrice(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await admin.endPrice(actor, f("id"))));
}

export async function copyPrices(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    const changed = await admin.copyPrices(actor, { sourceId: f("sourceId"), targetId: f("targetId"), percent: f("percent"), from: f("from"), rounded: on(f, "rounded") });
    return changed ? `${changed} prices changed.` : "Every price was already right. Nothing was changed.";
  });
}

export async function setFees(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await admin.setFees(actor, {
      listId: f("listId"), branchId: f("branchId"), doctorId: f("doctorId"), from: f("from"),
      fees: admin.FEE_KINDS.map((kind) => ({ kind, amount: f(`amount.${kind}`), share: f(`share.${kind}`) })),
    });
    return "Fees saved. Earlier bills keep the old fees.";
  });
}

const payer = (f: Field) => ({
  name: f("name"), type: f("type"), priceListId: f("priceListId"), bedTypeId: f("bedTypeId"), discount: f("discount"), share: f("share"),
  allowsOp: on(f, "allowsOp"), allowsIp: on(f, "allowsIp"), allowsPharmacy: on(f, "allowsPharmacy"), letterRequired: on(f, "letterRequired"),
});

export async function createPayer(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await payers.createPayer(actor, f("hospitalId"), { ...payer(f), code: f("code") });
    return "Payer added.";
  });
}

export async function updatePayer(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await payers.updatePayer(actor, f("id"), { ...payer(f), isActive: on(f, "isActive"), version: Number(f("version")) })));
}

const pack = (f: Field) => ({ name: f("name"), kind: f("kind"), days: f("days"), countFrom: f("countFrom") });

export async function createPackage(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await payers.createPackage(actor, f("hospitalId"), { ...pack(f), code: f("code") });
    return "Package added. Say what it covers, and give it a price under Prices.";
  });
}

export async function updatePackage(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await payers.updatePackage(actor, f("id"), { ...pack(f), isActive: on(f, "isActive"), version: Number(f("version")) })));
}

export async function addPackageItem(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await payers.addPackageItem(actor, f("packageId"), { code: f("code"), heading: f("heading"), maxQuantity: f("maxQuantity"), maxAmount: f("maxAmount") })));
}

export async function removePackageItem(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await payers.removePackageItem(actor, f("id"))));
}

export async function saveLimit(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await payers.saveLimit(actor, {
    hospitalId: f("hospitalId"), roleCode: f("roleCode"), kind: f("kind"), mode: f("mode"), maxAmount: f("maxAmount"), maxPercent: f("maxPercent"),
  })));
}

const referrer = (f: Field) => ({ name: f("name"), kind: f("kind"), phone: f("phone"), address: f("address") });

export async function createReferrer(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => {
    await payers.createReferrer(actor, f("hospitalId"), referrer(f));
    return "Added.";
  });
}

export async function updateReferrer(_: ActionState, form: FormData) {
  return runAction(form, async (actor, f) => void (await payers.updateReferrer(actor, f("id"), { ...referrer(f), isActive: on(f, "isActive"), version: Number(f("version")) })));
}

export interface ImportState extends ActionState {
  result?: ImportResult;
}

/** Checks a file, or checks and saves it. The browser sends the file each time; nothing is kept between. */
export async function importFile(_: ImportState, form: FormData): Promise<ImportState> {
  let result: ImportResult | undefined;
  const state = await runAction(form, async (actor, f) => {
    const file = form.get("file");
    const text = file instanceof File && file.size <= MAX_BYTES ? await file.text() : null;
    if (text === null) return void (result = { rows: 0, problems: [{ line: 1, message: "Choose a CSV file of up to 700 KB." }] });
    result = await runImport(actor, f("kind"), text, { listId: f("listId"), from: f("from"), save: f("save") === "yes" });
  });
  return state.error ? { error: state.error } : { result };
}
