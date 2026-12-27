/**
 * FICTIONAL price lists, medicines, tests, beds and payers for demonstration. Every price, range and
 * interaction here is made up or simplified: none may be used for real care. Safe to repeat:
 * existing rows are left as an administrator changed them.
 */
import type { BillHeading, PrismaClient } from "../src/generated/prisma/client";
import { hospitalDefaults } from "../src/modules/organization/defaults";

type Range = [low: number | null, high: number | null, criticalLow?: number, criticalHigh?: number];
type Line = [name: string, unit: string | null, range?: Range | string[], female?: Range];

/** [code, name, module, category, department, heading, price, minutes] */
const SERVICES: [string, string, string, string, string, BillHeading, number, number][] = [
  ["LAB-CBC", "Complete blood count", "laboratory", "LAB_TEST", "LAB", "INVESTIGATION", 300, 120],
  ["LAB-GLU", "Blood glucose, fasting", "laboratory", "LAB_TEST", "LAB", "INVESTIGATION", 100, 60],
  ["LAB-RFT", "Kidney function test", "laboratory", "LAB_TEST", "LAB", "INVESTIGATION", 600, 180],
  ["LAB-LFT", "Liver function test", "laboratory", "LAB_TEST", "LAB", "INVESTIGATION", 700, 180],
  ["LAB-URINE", "Urine routine", "laboratory", "LAB_TEST", "LAB", "INVESTIGATION", 150, 120],
  ["RAD-CXR", "Chest X-ray", "radiology", "IMAGING", "RAD", "INVESTIGATION", 400, 90],
  ["RAD-USG-ABD", "Ultrasound abdomen", "radiology", "IMAGING", "RAD", "INVESTIGATION", 1200, 120],
  ["RAD-USG-PREG", "Ultrasound in pregnancy", "radiology", "ULTRASOUND_PREGNANCY", "RAD", "INVESTIGATION", 1500, 120],
  ["RAD-CT-HEAD", "CT head, plain", "radiology", "IMAGING", "RAD", "INVESTIGATION", 3000, 180],
  ["SVC-DRESS", "Wound dressing", "nursing", "WARD_SERVICE", "GENMED", "SERVICE", 250, 60],
  ["SVC-OXYGEN", "Oxygen, per hour", "nursing", "WARD_SERVICE", "GENMED", "SERVICE", 80, 60],
  ["SVC-NEBUL", "Nebulisation", "nursing", "WARD_SERVICE", "GENMED", "SERVICE", 120, 30],
  ["SVC-REG", "Admission and records", "ipd", "WARD_SERVICE", "GENMED", "ADMISSION", 500, 30],
  ["BED-GEN", "General ward bed, per day", "ipd", "BED_DAY", "GENMED", "BED", 1000, 0],
  ["BED-PRIV", "Private room, per day", "ipd", "BED_DAY", "GENMED", "BED", 3500, 0],
  ["BED-ICU", "Intensive care bed, per day", "ipd", "BED_DAY", "GENMED", "BED", 6000, 0],
  ["BED-NURSE", "Nursing, per day", "ipd", "BED_DAY", "GENMED", "BED", 400, 0],
  ["BED-DUTY", "Duty doctor, per day", "ipd", "BED_DAY", "GENMED", "BED", 300, 0],
  ["OT-RENT", "Operation theatre, per surgery", "operation-theatre", "THEATRE", "GENSURG", "SURGERY", 5000, 0],
  ["OT-ANAES", "Anaesthesia fee", "operation-theatre", "THEATRE", "ANAES", "SURGERY", 4000, 0],
  ["SUR-APPX", "Appendix removal", "operation-theatre", "SURGERY", "GENSURG", "SURGERY", 25000, 0],
  ["SUR-HERNIA", "Hernia repair", "operation-theatre", "SURGERY", "GENSURG", "SURGERY", 28000, 0],
];

const TESTS: Record<string, { sample: string; container: string; lines: Line[] }> = {
  "LAB-CBC": { sample: "Blood", container: "Purple top", lines: [
    ["Haemoglobin", "g/dL", [13, 17, 6, 20], [12, 15, 6, 20]], ["White cell count", "10^3/uL", [4, 11, 1, 50]], ["Platelets", "10^3/uL", [150, 410, 20, 1000]], ["Packed cell volume", "%", [40, 50], [36, 46]],
  ] },
  "LAB-GLU": { sample: "Blood", container: "Grey top", lines: [["Glucose, fasting", "mg/dL", [70, 100, 45, 400]]] },
  "LAB-RFT": { sample: "Blood", container: "Yellow top", lines: [["Urea", "mg/dL", [15, 40, undefined, 200]], ["Creatinine", "mg/dL", [0.7, 1.3, undefined, 7], [0.6, 1.1, undefined, 7]], ["Sodium", "mmol/L", [135, 145, 120, 160]], ["Potassium", "mmol/L", [3.5, 5.1, 2.5, 6.5]]] as Line[] },
  "LAB-LFT": { sample: "Blood", container: "Yellow top", lines: [["Bilirubin, total", "mg/dL", [0.2, 1.2, undefined, 15]], ["ALT", "U/L", [0, 45]], ["AST", "U/L", [0, 40]], ["Albumin", "g/dL", [3.5, 5.2]]] as Line[] },
  "LAB-URINE": { sample: "Urine", container: "Sterile cup", lines: [["Colour", null], ["Protein", null, ["Nil", "Trace", "1+", "2+", "3+"]], ["Sugar", null, ["Nil", "Trace", "1+", "2+", "3+"]]] },
};

/** [code, name, generic, strength, form, unit, category, tax, mrp, cost, options] */
const ITEMS: [string, string, string, string, string, string, string, number, number, number, Record<string, unknown>?][] = [
  ["MED-PCM500", "Paracetamol 500 mg tablet", "paracetamol", "500 mg", "Tablet", "tablet", "Medicines", 5, 2, 0.8, { defaultRoute: "Oral", defaultDoseUnit: "tablet" }],
  ["MED-AMOX500", "Amoxicillin 500 mg capsule", "amoxicillin", "500 mg", "Capsule", "capsule", "Medicines", 5, 8, 4, { defaultRoute: "Oral", defaultDoseUnit: "capsule", isAntibiotic: true, schedule: "H" }],
  ["MED-AZITH500", "Azithromycin 500 mg tablet", "azithromycin", "500 mg", "Tablet", "tablet", "Medicines", 5, 24, 12, { defaultRoute: "Oral", defaultDoseUnit: "tablet", isAntibiotic: true, schedule: "H" }],
  ["MED-IBU400", "Ibuprofen 400 mg tablet", "ibuprofen", "400 mg", "Tablet", "tablet", "Medicines", 5, 3, 1.2, { defaultRoute: "Oral", defaultDoseUnit: "tablet" }],
  ["MED-WARF5", "Warfarin 5 mg tablet", "warfarin", "5 mg", "Tablet", "tablet", "Medicines", 5, 6, 3, { defaultRoute: "Oral", defaultDoseUnit: "tablet", isHighRisk: true, schedule: "H" }],
  ["MED-METF500", "Metformin 500 mg tablet", "metformin", "500 mg", "Tablet", "tablet", "Medicines", 5, 3, 1.5, { defaultRoute: "Oral", defaultDoseUnit: "tablet", schedule: "H" }],
  ["MED-AMLO5", "Amlodipine 5 mg tablet", "amlodipine", "5 mg", "Tablet", "tablet", "Medicines", 5, 4, 1.8, { defaultRoute: "Oral", defaultDoseUnit: "tablet", schedule: "H" }],
  ["MED-PANT40", "Pantoprazole 40 mg tablet", "pantoprazole", "40 mg", "Tablet", "tablet", "Medicines", 5, 9, 4, { defaultRoute: "Oral", defaultDoseUnit: "tablet", schedule: "H" }],
  ["MED-CEFT1G", "Ceftriaxone 1 g injection", "ceftriaxone", "1 g", "Injection", "vial", "Medicines", 5, 60, 30, { defaultRoute: "Intravenous", defaultDoseUnit: "g", isAntibiotic: true, schedule: "H1" }],
  ["MED-INSREG", "Insulin, regular 100 units/ml", "insulin", "100 units/ml", "Injection", "vial", "Medicines", 5, 150, 90, { defaultRoute: "Subcutaneous", defaultDoseUnit: "unit", isHighRisk: true, keepCold: true, schedule: "H" }],
  ["MED-MORPH10", "Morphine 10 mg injection", "morphine", "10 mg/ml", "Injection", "ampoule", "Medicines", 5, 45, 20, { defaultRoute: "Intravenous", defaultDoseUnit: "mg", isHighRisk: true, isRestricted: true, schedule: "X" }],
  ["MED-ADREN1", "Adrenaline 1 mg injection", "adrenaline", "1 mg/ml", "Injection", "ampoule", "Medicines", 5, 20, 8, { defaultRoute: "Intramuscular", defaultDoseUnit: "mg", isHighRisk: true, isEmergencyStock: true, schedule: "H" }],
  ["FLU-NS500", "Normal saline 500 ml", "sodium chloride 0.9%", "0.9%", "Infusion", "bottle", "Fluids", 5, 45, 22, { defaultRoute: "Intravenous", defaultDoseUnit: "ml" }],
  ["CON-SYR5", "Syringe 5 ml", "", "", "Consumable", "piece", "Consumables", 5, 8, 3, { isMedicine: false }],
  ["CON-CANN20", "IV cannula 20G", "", "", "Consumable", "piece", "Consumables", 5, 60, 25, { isMedicine: false }],
  ["CON-GLOVE", "Surgical gloves, pair", "", "", "Consumable", "pair", "Consumables", 5, 40, 18, { isMedicine: false }],
  ["CON-GAUZE", "Gauze pack", "", "", "Consumable", "pack", "Consumables", 5, 25, 10, { isMedicine: false, hasExpiry: false }],
];

/** A few well-known pairs, to show how warnings work. A senior doctor must supply the real list. */
const INTERACTIONS: [string, string, "CONTRAINDICATED" | "MAJOR" | "MODERATE" | "MINOR", string][] = [
  ["ibuprofen", "warfarin", "MAJOR", "Higher risk of bleeding (demonstration entry)."],
  ["azithromycin", "warfarin", "MODERATE", "May raise the effect of warfarin (demonstration entry)."],
];

const CODES: [string, string][] = [
  ["A09", "Gastroenteritis, presumed infectious"], ["B34.9", "Viral infection, unspecified"], ["D64.9", "Anaemia, unspecified"], ["E11.9", "Type 2 diabetes mellitus without complications"],
  ["E78.5", "Hyperlipidaemia, unspecified"], ["I10", "Essential (primary) hypertension"], ["J02.9", "Acute pharyngitis, unspecified"], ["J06.9", "Acute upper respiratory infection, unspecified"],
  ["J18.9", "Pneumonia, unspecified"], ["J45.9", "Asthma, unspecified"], ["K29.7", "Gastritis, unspecified"], ["K35.8", "Acute appendicitis, other and unspecified"], ["K40.9", "Inguinal hernia, one side, without obstruction or gangrene"],
  ["M54.5", "Low back pain"], ["N39.0", "Urinary tract infection, site not specified"], ["R05", "Cough"], ["R50.9", "Fever, unspecified"], ["R51", "Headache"], ["S01.9", "Open wound of head, part unspecified"], ["Z00.0", "General medical examination"],
];

export async function loadMasters(db: PrismaClient): Promise<void> {
  const modules = new Map((await db.module.findMany({ select: { id: true, code: true } })).map((m) => [m.code, m.id]));
  const services = new Map<string, string>();
  for (const [code, name, module, category, , billHeading, , minutes] of SERVICES) {
    const row = await db.service.upsert({
      where: { code }, update: { billHeading },
      create: { code, name, moduleId: modules.get(module)!, category, billHeading, defaultTurnaroundMinutes: minutes || null, quantityEditable: category !== "SURGERY" },
    });
    services.set(code, row.id);
  }
  for (const [code, test] of Object.entries(TESTS)) {
    const serviceId = services.get(code)!;
    await db.labTestSetup.upsert({ where: { serviceId }, update: {}, create: { serviceId, sampleType: test.sample, container: test.container } });
    for (const [i, [name, unit, range, female]] of test.lines.entries()) {
      if (await db.testParameter.findUnique({ where: { serviceId_name: { serviceId, name } } })) continue;
      const choices = range && typeof range[0] === "string" ? (range as string[]) : [];
      const row = (r: Range, sex?: "MALE" | "FEMALE") => ({ sex, low: r[0], high: r[1], criticalLow: r[2], criticalHigh: r[3] });
      const numbers = range && !choices.length ? (range as Range) : null;
      await db.testParameter.create({ data: {
        serviceId, name, unit, rank: i + 1, kind: choices.length ? "CHOICE" : numbers ? "NUMBER" : "TEXT", choices,
        referenceRanges: { create: numbers ? (female ? [row(numbers, "MALE"), row(female, "FEMALE")] : [row(numbers)]) : choices.length ? [{ textValue: choices[0] }] : [] },
      } });
    }
  }
  for (const [code, minutes, anaesthesia] of [["SUR-APPX", 60, "GENERAL"], ["SUR-HERNIA", 90, "SPINAL"]] as const) {
    const serviceId = services.get(code)!;
    await db.surgery.upsert({ where: { serviceId }, update: {}, create: { serviceId, minutes, anaesthesia } });
  }
  const items = new Map<string, { id: string; mrp: number; cost: number; hasExpiry: boolean }>();
  for (const [code, name, genericName, strength, form, unit, category, taxPercent, mrp, cost, options] of ITEMS) {
    const { id: categoryId } = await db.itemCategory.upsert({ where: { name: category }, update: {}, create: { name: category } });
    const row = await db.item.upsert({ where: { code }, update: {}, create: {
      code, name, genericName: genericName || null, strength: strength || null, form, unit, categoryId, taxPercent, minimumQuantity: 50, manufacturer: "Demo Pharma (fictional)", ...options,
    } });
    items.set(code, { id: row.id, mrp, cost, hasExpiry: row.hasExpiry });
  }
  for (const [genericA, genericB, level, note] of INTERACTIONS) {
    await db.medicineInteraction.upsert({ where: { genericA_genericB: { genericA, genericB } }, update: {}, create: { genericA, genericB, level, note } });
  }
  await db.diagnosisCode.createMany({ data: CODES.map(([code, description]) => ({ code, description })), skipDuplicates: true });

  for (const hospital of await db.hospital.findMany({ include: { branches: true } })) {
    // Test hospitals look after themselves.
    if (hospital.code.startsWith("T-")) continue;
    await db.$transaction((tx) => hospitalDefaults(tx, hospital.id));
    const hospitalId = hospital.id;
    const standard = await db.priceList.findFirstOrThrow({ where: { hospitalId, isStandard: true } });
    const corporate = await db.priceList.upsert({ where: { hospitalId_code: { hospitalId, code: "CORPORATE" } }, update: {}, create: { hospitalId, code: "CORPORATE", name: "Company prices" } });
    const from = new Date("2026-04-01T00:00:00+05:30");
    const priced = new Set((await db.price.findMany({ where: { priceListId: { in: [standard.id, corporate.id] } }, select: { priceListId: true, serviceId: true } })).map((p) => `${p.priceListId}:${p.serviceId}`));
    await db.price.createMany({ data: SERVICES.flatMap(([code, , , , , , price]) => {
      const serviceId = services.get(code)!;
      return [{ priceListId: standard.id, serviceId, amount: price, effectiveFrom: from }, { priceListId: corporate.id, serviceId, amount: Math.round(price * 0.9), effectiveFrom: from }]
        .filter((p) => !priced.has(`${p.priceListId}:${serviceId}`));
    }) });
    const bedTypes = new Map<string, string>();
    for (const [code, name, isCritical, charges] of [["GENERAL", "General ward", false, ["BED-GEN", "BED-NURSE", "BED-DUTY"]], ["PRIVATE", "Private room", false, ["BED-PRIV", "BED-NURSE", "BED-DUTY"]], ["ICU", "Intensive care", true, ["BED-ICU", "BED-NURSE", "BED-DUTY"]]] as const) {
      const row = await db.bedType.upsert({ where: { hospitalId_code: { hospitalId, code } }, update: {}, create: { hospitalId, code, name, isCritical } });
      bedTypes.set(code, row.id);
      await db.bedTypeCharge.createMany({ data: charges.map((c) => ({ bedTypeId: row.id, serviceId: services.get(c)! })), skipDuplicates: true });
    }
    for (const payer of [
      { code: "SELF", name: "Self-pay", type: "SELF" as const },
      { code: "DEMOCARE", name: "DemoCare Insurance (fictional)", type: "INSURANCE" as const, payerSharePercent: 80, discountPercent: 5, bedTypeId: bedTypes.get("PRIVATE") },
      { code: "SAMPLECO", name: "Sample Industries (fictional)", type: "COMPANY" as const, payerSharePercent: 100, letterRequired: true, priceListId: corporate.id, bedTypeId: bedTypes.get("GENERAL") },
      { code: "SCHEME", name: "Demo State Scheme (fictional)", type: "SCHEME" as const, payerSharePercent: 100, allowsPharmacy: false },
    ]) await db.payer.upsert({ where: { hospitalId_code: { hospitalId, code: payer.code } }, update: {}, create: { hospitalId, ...payer } });
    await db.vendor.upsert({ where: { hospitalId_name: { hospitalId, name: "Demo Medical Supplies (fictional)" } }, update: {}, create: { hospitalId, name: "Demo Medical Supplies (fictional)", paymentDays: 30 } });
    const packages: [string, string, "TESTS" | "SURGERY", number | null, number, { service?: string; heading?: BillHeading; max?: number }[]][] = [
      ["PKG-BASIC", "Basic health check", "TESTS", null, 800, [{ service: "LAB-CBC" }, { service: "LAB-GLU" }, { service: "LAB-RFT" }]],
      ["PKG-APPX", "Appendix removal, 3 days", "SURGERY", 3, 45000, [{ heading: "SURGERY" }, { heading: "BED" }, { heading: "PHARMACY", max: 5000 }, { heading: "CONSUMABLE", max: 3000 }]],
    ];
    for (const [code, name, kind, days, price, covers] of packages) {
      if (await db.package.findUnique({ where: { hospitalId_code: { hospitalId, code } } })) continue;
      await db.package.create({ data: {
        hospitalId, code, name, kind, days, prices: { create: { priceListId: standard.id, amount: price, effectiveFrom: from } },
        packageItems: { create: covers.map((c) => ({ serviceId: c.service ? services.get(c.service)! : null, heading: c.heading, maxQuantity: c.service ? 1 : null, maxAmount: c.max })) },
      } });
    }
    if (!(await db.referrer.count({ where: { hospitalId } }))) await db.referrer.create({ data: { hospitalId, name: "Dr Sample Referrer (fictional)" } });

    for (const branch of hospital.branches) {
      const branchId = branch.id;
      const departments = new Map((await db.department.findMany({ where: { branchId }, select: { id: true, code: true } })).map((d) => [d.code, d.id]));
      for (const [code, , , , department] of SERVICES) {
        const key = { serviceId: services.get(code)!, branchId, departmentId: departments.get(department)! };
        if (!(await db.serviceDepartment.findFirst({ where: key }))) await db.serviceDepartment.create({ data: key });
      }
      const place = (code: string, name: string, type: "WARD" | "ROOM", department: string) => db.location.upsert({
        where: { branchId_code: { branchId, code } }, update: {}, create: { branchId, code, name, type, departmentId: departments.get(department) },
      });
      const wards = { GEN: await place("WARD-GEN", "General ward", "WARD", "GENMED"), SURG: await place("WARD-SURG", "Surgical ward", "WARD", "GENSURG"), ICU: await place("WARD-ICU", "Intensive care", "WARD", "GENMED") };
      await place("OT-1", "Operation theatre 1", "ROOM", "GENSURG");
      await place("XR-1", "X-ray room 1", "ROOM", "RAD");
      await place("USG-1", "Ultrasound room 1", "ROOM", "RAD");
      const beds: [string, string, string][] = [
        ...Array.from({ length: 8 }, (_, i): [string, string, string] => [`G${i + 1}`, wards.GEN.id, "GENERAL"]), ...Array.from({ length: 4 }, (_, i): [string, string, string] => [`S${i + 1}`, wards.SURG.id, "GENERAL"]),
        ["P1", wards.GEN.id, "PRIVATE"], ["P2", wards.SURG.id, "PRIVATE"], ["ICU1", wards.ICU.id, "ICU"], ["ICU2", wards.ICU.id, "ICU"],
      ];
      await db.bed.createMany({ data: beds.map(([code, locationId, type]) => ({ branchId, code, locationId, bedTypeId: bedTypes.get(type)! })), skipDuplicates: true });
      const store = (code: string, name: string, kind: "CENTRAL" | "PHARMACY" | "DEPARTMENT" | "QUARANTINE", department?: string) => db.store.upsert({
        where: { branchId_code: { branchId, code } }, update: {}, create: { branchId, code, name, kind, departmentId: department ? departments.get(department) : null },
      });
      const central = await store("MAIN", "Main store", "CENTRAL");
      const pharmacy = await store("PHARM", "Pharmacy", "PHARMACY", "PHARM");
      await store("WARD", "General ward store", "DEPARTMENT", "GENMED");
      const theatre = await store("OT", "Theatre store", "DEPARTMENT", "GENSURG");
      await store("HOLD", "Not for sale", "QUARANTINE");
      // Opening stock, once. Each batch is shared by the branches, as a delivery would be.
      if (!(await db.stockMovement.findFirst({ where: { store: { branchId } } }))) {
        for (const [code, item] of items) {
          const batch = (batchNumber: string, expiry: string) => db.itemBatch.upsert({
            where: { itemId_batchNumber: { itemId: item.id, batchNumber } }, update: {},
            create: { itemId: item.id, batchNumber, expiry: item.hasExpiry ? new Date(expiry) : null, mrp: item.mrp, unitCost: item.cost },
          });
          const [near, far] = [await batch(`${code.slice(4)}-A`, "2027-02-28"), await batch(`${code.slice(4)}-B`, "2028-06-30")];
          const opening = (storeId: string, batchId: string, quantity: number) => ({ storeId, batchId, quantity, kind: "OPENING" as const, sourceType: "opening", sourceId: branchId, reason: "Demonstration opening stock" });
          await db.stockMovement.createMany({ data: [
            opening(pharmacy.id, near.id, 60), opening(pharmacy.id, far.id, 400), opening(central.id, far.id, 1000),
            ...(code.startsWith("CON") || code.startsWith("FLU") ? [opening(theatre.id, far.id, 100)] : []),
          ] });
        }
      }
    }
  }
}

/** Consultation fees for every doctor who has none yet. Made up. */
export async function loadFees(db: PrismaClient): Promise<void> {
  const doctors = await db.userRole.findMany({
    where: { role: { code: "DOCTOR" }, revokedAt: null, branchId: { not: null } }, select: { userId: true, branchId: true, branch: { select: { hospitalId: true } } },
  });
  for (const doctor of doctors) {
    const list = await db.priceList.findFirst({ where: { hospitalId: doctor.branch!.hospitalId, isStandard: true } });
    if (!list) continue;
    for (const [kind, amount] of [["FIRST", 500], ["FOLLOW_UP", 300], ["EMERGENCY", 800], ["INPATIENT", 600], ["CROSS", 700]] as const) {
      const key = { doctorId: doctor.userId, branchId: doctor.branchId!, priceListId: list.id, kind };
      if (!(await db.doctorFee.findFirst({ where: key }))) await db.doctorFee.create({ data: { ...key, amount, sharePercent: 50, effectiveFrom: new Date("2026-04-01T00:00:00+05:30") } });
    }
    await db.doctorProfile.upsert({ where: { userId: doctor.userId }, update: {}, create: { userId: doctor.userId, registrationNumber: `DEMO-${doctor.userId.slice(-6).toUpperCase()}`, qualification: "MBBS (fictional)" } });
  }
}
