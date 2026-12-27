/** What the pharmacy's screens read: work waiting, finding people, filling a sale, registers and prints. */
import "server-only";

import type { DrugSchedule } from "@/generated/prisma/client";
import { Invalid } from "@/modules/access/errors";
import { authorize, type Actor } from "@/modules/access/service";
import { sum } from "@/modules/billing/money";
import { openCounter } from "@/modules/billing/service";
import { searchPatients } from "@/modules/patients/service";
import { settingOf } from "@/modules/settings/service";
import { itemText } from "@/modules/stores/policy";
import { batchesFor, isId, storesFor, type BatchChoice } from "@/modules/stores/service";
import { getDb } from "@/server/db/client";

import { requireCounter, requireDispenser, saleWhere } from "./access";
import { otherPharmacists } from "./giving";
import { doseText } from "./policy";
import { givenOf, prescriptionById, prescriptionByNumber, prescriptionsOf, requireInForce, waitingPrescriptions } from "./prescriptions";
import { allergyGroups, type AllergyGroup } from "@/modules/prescribing/allergy-groups";
import { allergiesOf, audit, nameOf, personOf, stayOf } from "./sales";
import { waitingRequests, wardReturns } from "./wards";

/** The pharmacy stores this person sells from in a branch. */
export const countersFor = async (actor: Actor, branchId: string) => (await storesFor(actor, "update", branchId)).filter((s) => s.kind === "PHARMACY");

export async function pharmacyHome(actor: Actor, branchId: string) {
  await requireDispenser(actor);
  const [stores, requests, returns, session] = await Promise.all([countersFor(actor, branchId), waitingRequests(actor, branchId), wardReturns(actor, branchId), openCounter(actor, branchId)]);
  return { stores, requests, returns, counter: session, prescriptions: stores.length ? await waitingPrescriptions(branchId) : [] };
}

export interface Found { key: string; title: string; detail: string; href: string; action: string }

/**
 * Finds a prescription, bill or patient by what someone brings to the window. Patients are those a
 * prescription or a ward's request has brought to the pharmacy; anyone else buys as a customer.
 */
export async function find(actor: Actor, typed: string): Promise<Found[]> {
  await requireDispenser(actor);
  const q = typed.trim().slice(0, 80);
  if (q.length < 3) return [];
  const stores = (await storesFor(actor, "update")).filter((s) => s.kind === "PHARMACY"), branchIds = [...new Set(stores.map((s) => s.branchId))];
  if (!branchIds.length) return [];
  const number = { equals: q, mode: "insensitive" as const }, when = (d: Date | null) => d?.toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "Asia/Kolkata" }) ?? "";
  const [prescription, sale, people] = await Promise.all([
    prescriptionByNumber(q, branchIds),
    getDb().pharmacySale.findFirst({ where: { branchId: { in: branchIds }, isConsumption: false, OR: [{ number }, { account: { bills: { some: { number, series: "PHB" } } } }] }, orderBy: { createdAt: "desc" }, select: { id: true, number: true, createdAt: true } }),
    searchPatients(actor, q),
  ]);
  const about = await prescriptionsOf(people.map((p) => p.id), branchIds);
  const rx = (p: { id: string; number: string; issuedAt: Date | null; doctor: { name: string } }, who?: string): Found =>
    ({ key: `rx${p.id}`, title: who ?? p.number, detail: [who ? p.number : null, p.doctor.name, when(p.issuedAt)].filter(Boolean).join(" · "), href: `/pharmacy/sale?prescription=${p.id}`, action: "Open prescription" });
  const found: Found[] = prescription ? [rx(prescription)] : [];
  if (sale) found.push({ key: sale.id, title: sale.number, detail: `Sold ${when(sale.createdAt)}`, href: `/pharmacy/sales/${sale.id}`, action: "Open sale" });
  for (const p of people.slice(0, 10)) {
    const who = `${nameOf(p)} · ${p.uhid}`;
    found.push(...about.filter((a) => a.patientId === p.id).slice(0, 3).map((a) => rx(a, who)));
    found.push({ key: p.id, title: who, detail: "Without a prescription from here", href: `/pharmacy/sale?patient=${p.id}`, action: "Counter sale" });
  }
  return found;
}

export interface SaleLine {
  prescriptionLineId: string | null;
  /** What the doctor wrote. */
  asked: string; dose: string | null; askedItemId: string | null; left: number | null; given: number;
  item: SaleItem | null;
}
export interface SaleItem { id: string; name: string; unit: string; genericName: string | null; highRisk: boolean; prescriptionOnly: boolean; discountAllowed: boolean; lookAlike: boolean; keepCold: boolean; batches: BatchChoice[] }

const saleItem = (item: { id: string; name: string; strength: string | null; unit: string; genericName: string | null; isHighRisk: boolean; schedule: DrugSchedule; discountAllowed: boolean; isLookAlike: boolean; keepCold: boolean }, batches: BatchChoice[]): SaleItem => ({
  id: item.id, name: itemText(item), unit: item.unit, genericName: item.genericName, highRisk: item.isHighRisk, prescriptionOnly: item.schedule !== "NONE",
  discountAllowed: item.discountAllowed, lookAlike: item.isLookAlike, keepCold: item.keepCold, batches,
});

/** An item chosen by hand, with the batches that may be sold. */
export async function itemForSale(actor: Actor, storeId: string, itemId: string): Promise<SaleItem | null> {
  await requireCounter(actor, storeId, "create");
  const item = isId(itemId) ? await getDb().item.findFirst({ where: { id: itemId, isActive: true, isSellable: true } }) : null;
  return item && saleItem(item, (await batchesFor(actor, storeId, [item.id])).get(item.id) ?? []);
}

/** For issuing to a ward: the batches of what was asked for, and who may check a high-risk one. */
export async function issueChoices(actor: Actor, storeId: string, itemIds: string[]) {
  const store = await requireCounter(actor, storeId, "create"), db = getDb();
  const [items, batches, checkers, secondCheck] = await Promise.all([
    db.item.findMany({ where: { id: { in: itemIds } } }), batchesFor(actor, storeId, itemIds), otherPharmacists(store.branchId, actor.userId), settingOf("pharmacy.highRiskSecondCheck", { branchId: store.branchId }),
  ]);
  return { items: new Map(items.map((i) => [i.id, saleItem(i, batches.get(i.id) ?? [])])), checkers: checkers.map((c) => ({ id: c.id, name: c.name })), secondCheck };
}

/** Everything the sale screen starts with. */
export async function startSale(actor: Actor, storeId: string, about: { prescriptionId?: string; patientId?: string }) {
  const prescription = about.prescriptionId && isId(about.prescriptionId) ? await prescriptionById(about.prescriptionId) : null;
  if (about.prescriptionId && !prescription) throw new Invalid("No such prescription.");
  const asked = prescription?.patientId ?? (about.patientId && isId(about.patientId) ? about.patientId : null);
  const store = await requireCounter(actor, storeId, "create");
  if (prescription) requireInForce(prescription, store.branchId);
  if (asked) await requireCounter(actor, storeId, "create", asked);
  const place = { branchId: store.branchId };
  const [checkers, secondCheck, warnings, counter] = await Promise.all([otherPharmacists(store.branchId, actor.userId), settingOf("pharmacy.highRiskSecondCheck", place), settingOf("clinical.medicineWarnings", place), openCounter(actor, store.branchId)]);
  const base = { store: { id: store.id, name: store.name, branchId: store.branchId }, checkers: checkers.map((c) => ({ id: c.id, name: c.name })), secondCheck, counterOpen: !!counter };
  if (!asked) return { ...base, patient: null, prescription: null, lines: [] as SaleLine[], stay: null, allergies: [], allergyFamilies: [] as AllergyGroup[] };

  const person = await personOf(asked);
  const lines = prescription?.prescriptionLines ?? [];
  const [patient, allergies, stay, given, batches] = await Promise.all([
    getDb().patient.findUniqueOrThrow({ where: { id: person.id }, select: { id: true, givenName: true, familyName: true, uhid: true, sex: true, allergyStatus: true } }),
    allergiesOf(person.ids), stayOf(person.ids, store.branchId), givenOf(lines.map((l) => l.id)), batchesFor(actor, storeId, lines.flatMap((l) => (l.itemId ? [l.itemId] : []))),
  ]);
  if (prescription) await getDb().$transaction((tx) => audit(tx, actor, "prescription.opened_at_pharmacy", "prescription", prescription.id, { branchId: store.branchId, patientId: person.id }));
  return {
    ...base, stay: stay && { number: stay.number }, allergies: warnings ? allergies : [], allergyFamilies: allergyGroups(await settingOf("clinical.allergyGroups", place)),
    patient: { id: patient.id, name: nameOf(patient), uhid: patient.uhid, allergiesAsked: patient.allergyStatus !== "NOT_ASKED" },
    prescription: prescription && { id: prescription.id, number: prescription.number, doctor: prescription.doctor.name, issuedAt: prescription.issuedAt },
    stopped: lines.filter((l) => l.stoppedAt).map((l) => l.medicineName),
    lines: lines.filter((l) => !l.stoppedAt).map((l): SaleLine => {
      const already = Number(given.get(l.id) ?? 0);
      return {
        prescriptionLineId: l.id, asked: l.medicineName, dose: `${doseText(l)}${l.instructions ? `. ${l.instructions}` : ""}`, askedItemId: l.itemId, given: already, left: l.quantity ? Math.max(0, Number(l.quantity) - already) : null,
        item: l.item && l.item.isActive && l.item.isSellable ? saleItem(l.item, batches.get(l.item.id) ?? []) : null,
      };
    }),
  };
}

// ───── Registers and prints ─────

/** Medicines of a schedule given out between two dates, as the law asks a pharmacy to keep. */
export async function medicineRegister(actor: Actor, branchId: string, filter: { schedule: "H1" | "X"; from: Date; to: Date }) {
  await requireDispenser(actor);
  const access = await authorize(actor, "dispensing", "read");
  const rows = await getDb().pharmacySaleLine.findMany({
    where: { item: { schedule: filter.schedule }, sale: { AND: [{ branchId, isConsumption: false, createdAt: { gte: filter.from, lt: filter.to } }, saleWhere(access)] } },
    include: {
      item: true, batch: { select: { batchNumber: true } }, saleReturnLines: { select: { quantity: true } }, prescriptionLine: { select: { prescription: { select: { number: true, doctor: { select: { name: true } } } } } },
      sale: { include: { branch: { select: { name: true, address: true } }, patient: { select: { givenName: true, familyName: true, uhid: true } }, account: { select: { customerName: true } } } },
    },
    orderBy: { sale: { createdAt: "asc" } }, take: 1000,
  });
  return rows.map((r) => ({
    id: r.id, at: r.sale.createdAt, number: r.sale.number, saleId: r.saleId, patient: r.sale.patient ? `${nameOf(r.sale.patient)} (${r.sale.patient.uhid})` : r.sale.account.customerName ?? "Customer",
    prescriber: r.prescriptionLine ? `${r.prescriptionLine.prescription.doctor.name}, ${r.sale.branch.name}${r.sale.branch.address ? `, ${r.sale.branch.address}` : ""}` : [r.sale.prescriberName, r.sale.prescriberAddress].filter(Boolean).join(", ") || "Ward request",
    medicine: itemText(r.item), unit: r.item.unit, batch: r.batch.batchNumber, quantity: r.quantity, returned: sum(r.saleReturnLines.map((l) => l.quantity)),
  }));
}

/** A sale's bill for printing, with its tax by rate. */
export async function billForPrint(actor: Actor, saleId: string) {
  const access = await authorize(actor, "dispensing", "read"), db = getDb();
  const sale = isId(saleId) ? await db.pharmacySale.findFirst({ where: { AND: [{ id: saleId }, saleWhere(access)] }, include: { pharmacySaleLines: { select: { id: true } }, prescription: { select: { number: true, doctor: { select: { name: true } } } } } }) : null;
  if (!sale) return null;
  const line = await db.billLine.findFirst({ where: { charge: { sourceType: "pharmacy_sale_line", sourceId: { in: sale.pharmacySaleLines.map((l) => l.id) }, reversesId: null } }, select: { billId: true } });
  if (!line) return null;
  const bill = await db.bill.findUniqueOrThrow({ where: { id: line.billId }, include: {
    branch: { select: { id: true, timezone: true } }, account: { include: { patient: { select: { givenName: true, familyName: true, uhid: true } } } }, creditNotes: { select: { number: true, amount: true, createdAt: true } },
    paymentAllocations: { include: { payment: { select: { number: true, mode: true, reference: true } } } }, billLines: { include: { charge: { include: { item: true, batch: true } } }, orderBy: { id: "asc" } },
  } });
  // A bill of other work is printed by the billing counter.
  if (bill.series !== "PHB") return null;
  const charges = bill.billLines.map((l) => l.charge), rates = new Map<string, typeof charges>();
  for (const c of charges) rates.set(c.taxPercent.toString(), [...(rates.get(c.taxPercent.toString()) ?? []), c]);
  return {
    sale, bill, charges, tax: [...rates].map(([rate, of]) => ({ rate, tax: sum(of.map((c) => c.taxAmount)), taxable: sum(of.map((c) => c.total.minus(c.taxAmount))) })),
    paid: sum(bill.paymentAllocations.map((a) => a.amount)), credited: sum(bill.creditNotes.map((n) => n.amount)),
  };
}

export async function labelsFor(actor: Actor, saleId: string) {
  await requireDispenser(actor);
  const access = await authorize(actor, "dispensing", "read");
  const sale = isId(saleId) ? await getDb().pharmacySale.findFirst({ where: { AND: [{ id: saleId, isConsumption: false }, saleWhere(access)] }, include: {
    branch: { select: { id: true, name: true, phone: true, timezone: true, hospital: { select: { name: true } } } }, patient: { select: { givenName: true, familyName: true, uhid: true } }, account: { select: { customerName: true } },
    pharmacySaleLines: { where: { item: { isMedicine: true } }, include: { item: true, batch: true, prescriptionLine: true }, orderBy: { id: "asc" } },
  } }) : null;
  if (!sale) return null;
  // Two batches of one medicine are one label.
  const seen = new Map<string, { name: string; quantity: number; unit: string; batches: { number: string; expiry: Date | null }[]; how: string | null; route: string | null; notes: string | null; cold: boolean }>();
  for (const l of sale.pharmacySaleLines) {
    const key = `${l.itemId}:${l.prescriptionLineId}`, batch = { number: l.batch.batchNumber, expiry: l.batch.expiry }, before = seen.get(key);
    if (before) { before.quantity += Number(l.quantity); before.batches.push(batch); continue; }
    const rx = l.prescriptionLine;
    // Another strength may need another number of tablets, so its label is written by hand.
    const same = rx && (!rx.itemId || rx.itemId === l.itemId);
    seen.set(key, { name: itemText(l.item), quantity: Number(l.quantity), unit: l.item.unit, batches: [batch], how: same ? doseText(rx) : null, route: same ? rx.route : null, notes: rx?.instructions ?? null, cold: l.item.keepCold });
  }
  return { sale, name: sale.patient ? `${nameOf(sale.patient)} · ${sale.patient.uhid}` : sale.account.customerName ?? "", labels: [...seen.values()] };
}

