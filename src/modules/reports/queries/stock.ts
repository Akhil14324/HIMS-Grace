/** Pharmacy sales and stock. A sale is a charge for an item; stock comes from the movements. */
import "server-only";

import { settingOf } from "@/modules/settings/service";

import { count, date, dayOf, inPeriod, money, monthOf, number, S, text, time, WHO, type Column, type Query, type Report, type Sql } from "../define";

// ───── Pharmacy ─────

const BY = { day: "Day", month: "Month", item: "Item", manufacturer: "Manufacturer", rate: "Tax rate" };
const label = (by: string): Column => ({ key: "label", label: BY[by as keyof typeof BY], type: by === "day" ? "date" : by === "rate" ? "number" : "text" });
const soldBy = (q: Query): Sql => ({ day: dayOf(q, S`c."occurredAt"`), month: monthOf(q, S`c."occurredAt"`), item: S`i."name"`, manufacturer: S`coalesce(i."manufacturer", 'Not stated')`, rate: S`c."taxPercent"` })[q.by as keyof typeof BY];
const SOLD = (q: Query) => S`FROM charge c JOIN patient_account a ON a."id" = c."accountId" JOIN item i ON i."id" = c."itemId" LEFT JOIN item_batch n ON n."id" = c."batchId"
  WHERE c."kind" = 'ITEM' AND a."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`c."occurredAt"`)}`;
/** What a package covers is kept with its tax inside when the price has it inside. */
const COVERED = S`round(c."coveredAmount" / CASE WHEN c."taxIncluded" THEN 1 + c."taxPercent" / 100 ELSE 1 END, 2)`;

const sales: Report = {
  key: "pharmacy-sales", title: "Medicine sales and tax", group: "Pharmacy", who: WHO.sales, filters: ["dates"], about: "Items sold or used for patients, less what came back in the period.",
  by: { day: BY.day, month: BY.month, rate: BY.rate, manufacturer: BY.manufacturer, item: BY.item },
  columns: (by) => [label(by), ...(by === "item" ? [number("quantity", "Quantity"), text("unit", "Unit")] : []), money("sold", "Sold"), money("returned", "Returned"), money("total", "Total"), money("taxable", "Taxable value"), money("tax", "Tax"), money("covered", "In packages")],
  sql: (q) => S`SELECT ${soldBy(q)} AS "label", ${q.by === "item" ? S`i."id"` : S`NULL::uuid`} AS "id", ${q.by === "item" ? S`i."unit"` : S`NULL::text`} AS "unit", sum(c."quantity") AS "quantity", coalesce(sum(c."total") FILTER (WHERE c."reversesId" IS NULL), 0) AS "sold",
      coalesce(-sum(c."total") FILTER (WHERE c."reversesId" IS NOT NULL), 0) AS "returned", sum(c."total") AS "total", sum(c."total" - c."taxAmount") AS "taxable", sum(c."taxAmount") AS "tax", sum(c."coveredAmount") AS "covered"
    ${SOLD(q)} GROUP BY 1, 2, 3`,
  order: "1, 2",
};

const profit: Report = {
  key: "pharmacy-profit", title: "Medicine profit", group: "Pharmacy", who: WHO.sales, filters: ["dates"], about: "Price before tax, with what packages covered, less the batch's cost.",
  by: { item: BY.item, manufacturer: BY.manufacturer, month: BY.month, day: BY.day },
  columns: (by) => [label(by), money("value", "Sold, before tax"), money("cost", "Cost"), money("profit", "Profit"), number("percent", "Profit %")],
  sql: (q) => S`SELECT t."label", t."id", t."value", t."cost", t."value" - t."cost" AS "profit", CASE WHEN t."value" <> 0 THEN round(100 * (t."value" - t."cost") / t."value", 1) END AS "percent"
    FROM (SELECT ${soldBy(q)} AS "label", ${q.by === "item" ? S`i."id"` : S`NULL::uuid`} AS "id", sum(c."total" - c."taxAmount" + ${COVERED}) AS "value", sum(round(c."quantity" * coalesce(n."unitCost", 0), 2)) AS "cost" ${SOLD(q)} GROUP BY 1, 2) t`,
  order: (by) => (by === "day" || by === "month" ? "1" : `"profit" DESC, 1, 2`),
};

const returns: Report = {
  key: "medicine-returns", title: "Medicine returns", group: "Pharmacy", who: WHO.sales, filters: ["dates"], about: "Medicines patients brought back.",
  columns: [time("at", "Time"), text("number", "Return"), text("sale", "Sale"), text("item", "Item"), text("batch", "Batch"), number("quantity", "Quantity"), text("again", "Back on the shelf"), text("reason", "Reason"), money("value", "Value at MRP")],
  sql: (q) => S`SELECT r."createdAt" AS "at", r."number", l."id", s."number" AS "sale", i."name" AS "item", n."batchNumber" AS "batch", l."quantity", CASE WHEN l."restocked" OR k."kind" = 'ISSUE_IN' THEN 'Yes' WHEN k."kind" = 'COUNT_LOSS' THEN 'Destroyed' WHEN s."medicineRequestId" IS NOT NULL THEN 'To be checked' ELSE 'No' END AS "again", r."reason", round(l."quantity" * n."mrp", 2) AS "value"
    FROM sale_return_line l JOIN sale_return r ON r."id" = l."returnId" JOIN pharmacy_sale s ON s."id" = r."saleId" JOIN pharmacy_sale_line x ON x."id" = l."saleLineId" JOIN item_batch n ON n."id" = x."batchId" JOIN item i ON i."id" = x."itemId"
    LEFT JOIN stock_movement k ON k."sourceType" = 'ward_return_check' AND k."sourceId" = l."id" AND k."kind" IN ('ISSUE_IN', 'COUNT_LOSS')
    WHERE s."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`r."createdAt"`)}`,
  order: "1 DESC, 2, 3",
};

// ───── Stores ─────

const HELD = (q: Query) => S`FROM stock_balance k JOIN store s ON s."id" = k."storeId" JOIN item_batch n ON n."id" = k."batchId" JOIN item i ON i."id" = n."itemId" WHERE s."branchId" = ${q.branchId}::uuid`;
const stockNow: Report = {
  key: "stock-now", title: "Stock now", group: "Stores", who: WHO.stock, filters: [], about: "What each store holds at this moment, and its value.",
  by: { item: "Item", batch: "Batch", store: "Store" },
  columns: (by) => [
    ...(by === "store" ? [text("store", "Store"), count("items", "Items")] : [text("item", "Item"), text("code", "Code"), text("store", "Store")]),
    ...(by === "batch" ? [text("batch", "Batch"), date("expiry", "Expires")] : []), ...(by === "store" ? [] : [number("quantity", "Quantity"), text("unit", "Unit")]),
    money("cost", "Value at cost"), money("mrp", "Value at MRP"),
  ],
  sql: (q) => {
    const values = S`sum(k."quantity") AS "quantity", sum(round(k."quantity" * n."unitCost", 2)) AS "cost", sum(round(k."quantity" * n."mrp", 2)) AS "mrp"`;
    if (q.by === "store") return S`SELECT s."name" AS "store", s."id", count(DISTINCT i."id") AS "items", ${values} ${HELD(q)} AND k."quantity" > 0 GROUP BY s."id", s."name"`;
    return q.by === "batch"
      ? S`SELECT i."name" AS "item", s."name" AS "store", n."batchNumber" AS "batch", i."code", n."expiry", i."unit", ${values} ${HELD(q)} AND k."quantity" > 0 GROUP BY i."id", s."id", n."id"`
      : S`SELECT i."name" AS "item", i."code", s."name" AS "store", i."unit", ${values} ${HELD(q)} AND k."quantity" > 0 GROUP BY i."id", s."id"`;
  },
};

/** Opening and closing are worked back from the balance now, so only the movements since the first day are read. */
const stockPeriod: Report = {
  key: "stock-period", title: "Opening and closing stock", group: "Stores", who: WHO.stock, filters: ["dates"], about: "What each store held before the first day and after the last, and what moved between. Values are at cost.",
  by: { item: "Item", store: "Store" },
  columns: (by) => by === "store"
    ? [text("store", "Store"), money("openingValue", "Opening value"), money("inValue", "Came in"), money("outValue", "Went out"), money("closingValue", "Closing value")]
    : [text("item", "Item"), text("store", "Store"), text("unit", "Unit"), number("opening", "Opening"), number("received", "Received"), number("moved", "Between stores"), number("sold", "Sold"), number("used", "Used"),
      number("sentBack", "To vendor"), number("counted", "Count changes"), number("closing", "Closing"), money("openingValue", "Opening value"), money("closingValue", "Closing value")],
  sql: (q) => {
    const kind = (...kinds: string[]) => S`coalesce(sum(m."quantity") FILTER (WHERE m."createdAt" < ${q.to}::timestamptz AND m."kind"::text = ANY(${kinds}::text[])), 0)`;
    const moves = S`SELECT k."storeId", k."batchId", k."quantity" AS "now", coalesce(sum(m."quantity"), 0) AS "since", coalesce(sum(m."quantity") FILTER (WHERE m."createdAt" >= ${q.to}::timestamptz), 0) AS "after",
        ${kind("RECEIPT", "RECEIPT_REVERSAL", "OPENING")} AS "received", ${kind("ISSUE_IN", "ISSUE_OUT")} AS "moved", ${kind("SALE", "SALE_RETURN")} AS "sold", ${kind("CONSUMPTION", "CONSUMPTION_REVERSAL")} AS "used", ${kind("VENDOR_RETURN")} AS "sentBack", ${kind("COUNT_GAIN", "COUNT_LOSS")} AS "counted",
        coalesce(sum(m."quantity") FILTER (WHERE m."createdAt" < ${q.to}::timestamptz AND m."quantity" > 0), 0) AS "inside"
      FROM stock_balance k JOIN store s ON s."id" = k."storeId" LEFT JOIN stock_movement m ON m."storeId" = k."storeId" AND m."batchId" = k."batchId" AND m."createdAt" >= ${q.from}::timestamptz
      WHERE s."branchId" = ${q.branchId}::uuid GROUP BY k."storeId", k."batchId", k."quantity"`;
    const value = (quantity: Sql) => S`sum(round(${quantity} * n."unitCost", 2))`;
    const joined = S`FROM (${moves}) m JOIN store s ON s."id" = m."storeId" JOIN item_batch n ON n."id" = m."batchId" JOIN item i ON i."id" = n."itemId" WHERE m."now" <> 0 OR m."since" <> 0 OR m."received" <> 0 OR m."sold" <> 0 OR m."used" <> 0 OR m."moved" <> 0 OR m."sentBack" <> 0`;
    const opening = S`(m."now" - m."since")`, closing = S`(m."now" - m."after")`;
    return q.by === "store"
      ? S`SELECT s."name" AS "store", s."id", ${value(opening)} AS "openingValue", ${value(S`m."inside"`)} AS "inValue", ${value(S`(${opening} + m."inside" - ${closing})`)} AS "outValue", ${value(closing)} AS "closingValue" ${joined} GROUP BY s."id", s."name"`
      : S`SELECT i."name" AS "item", s."name" AS "store", i."code", i."unit", sum(${opening}) AS "opening", sum(m."received") AS "received", sum(m."moved") AS "moved", sum(m."sold") AS "sold", sum(m."used") AS "used", sum(m."sentBack") AS "sentBack", sum(m."counted") AS "counted",
          sum(${closing}) AS "closing", ${value(opening)} AS "openingValue", ${value(closing)} AS "closingValue" ${joined} GROUP BY i."id", s."id"`;
  },
};

const nearExpiry: Report = {
  key: "near-expiry", title: "Expired and near expiry", group: "Stores", who: WHO.stock, filters: [], about: "Batches in stock that have expired or soon will. The number of days is a setting.",
  columns: [date("expiry", "Expires"), number("days", "Days left"), text("state", "State"), text("item", "Item"), text("batch", "Batch"), text("store", "Store"), number("quantity", "Quantity"), text("unit", "Unit"), money("cost", "Value at cost")],
  sql: async (q) => {
    const days = await settingOf("stock.nearExpiryDays", { hospitalId: q.hospitalId, branchId: q.branchId });
    return S`SELECT n."expiry", i."name" AS "item", k."id", n."expiry" - ${q.today}::date AS "days", CASE WHEN n."expiry" < ${q.today}::date THEN 'Expired' ELSE 'Near expiry' END AS "state", n."batchNumber" AS "batch", s."name" AS "store", k."quantity", i."unit", round(k."quantity" * n."unitCost", 2) AS "cost"
      ${HELD(q)} AND k."quantity" > 0 AND n."expiry" <= ${q.today}::date + ${days}::int`;
  },
};

/** Items of the branch below their minimum, counting only what may be used. */
export const LOW_ITEMS = (q: Pick<Query, "branchId" | "today">) => S`
  SELECT i."id", i."name" AS "item", i."code", i."unit", i."minimumQuantity" AS "minimum", coalesce(h."quantity", 0) AS "quantity", i."isEmergencyStock"
  FROM item i LEFT JOIN (SELECT n."itemId", sum(k."quantity") AS "quantity" FROM stock_balance k JOIN store s ON s."id" = k."storeId" JOIN item_batch n ON n."id" = k."batchId"
    WHERE s."branchId" = ${q.branchId}::uuid AND s."kind" <> 'QUARANTINE' AND n."recalledAt" IS NULL AND (n."expiry" IS NULL OR n."expiry" >= ${q.today}::date) GROUP BY 1) h ON h."itemId" = i."id"
  WHERE i."isActive" AND i."minimumQuantity" > 0 AND coalesce(h."quantity", 0) < i."minimumQuantity"
    AND EXISTS (SELECT 1 FROM stock_balance k JOIN store s ON s."id" = k."storeId" JOIN item_batch n ON n."id" = k."batchId" WHERE s."branchId" = ${q.branchId}::uuid AND n."itemId" = i."id")`;

const belowMinimum: Report = {
  key: "below-minimum", title: "Below minimum stock", group: "Stores", who: WHO.stock, filters: [], about: "Items the branch keeps or has kept, with less usable stock than their minimum.",
  columns: [text("item", "Item"), text("code", "Code"), number("quantity", "In stock"), number("minimum", "Minimum"), number("missing", "Short by"), text("unit", "Unit"), text("emergency", "Emergency medicine")],
  sql: (q) => S`SELECT t."item", t."code", t."id", t."quantity", t."minimum", t."minimum" - t."quantity" AS "missing", t."unit", CASE WHEN t."isEmergencyStock" THEN 'Yes' END AS "emergency" FROM (${LOW_ITEMS(q)}) t`,
};

const PURCHASES = { vendor: "Vendor", receipt: "Invoice", item: "Item" };
const purchases: Report = {
  key: "purchases", title: "Purchases by vendor", group: "Stores", who: WHO.stock, filters: ["dates"], about: "Goods received in the period, without cancelled receipts.",
  by: PURCHASES,
  columns: (by) => by === "vendor" ? [text("vendor", "Vendor"), count("invoices", "Invoices"), money("received", "Received"), money("returned", "Sent back"), money("net", "Net")]
    : by === "receipt" ? [time("at", "Received"), text("number", "Receipt"), text("vendor", "Vendor"), text("invoice", "Invoice"), date("invoiceDate", "Invoice date"), text("store", "Store"), money("total", "Total")]
      : [text("item", "Item"), text("code", "Code"), text("unit", "Unit"), number("quantity", "Quantity"), number("free", "Free"), money("total", "Total"), number("average", "Average cost of one")],
  sql: (q) => {
    const rows = S`goods_receipt g JOIN store s ON s."id" = g."storeId" JOIN vendor v ON v."id" = g."vendorId"`;
    const where = S`WHERE s."branchId" = ${q.branchId}::uuid AND g."cancelledAt" IS NULL AND ${inPeriod(q, S`g."createdAt"`)}`;
    if (q.by === "receipt") return S`SELECT g."createdAt" AS "at", g."number", v."name" AS "vendor", g."invoiceNumber" AS "invoice", g."invoiceDate", s."name" AS "store", g."total" FROM ${rows} ${where}`;
    if (q.by === "item") {
      return S`SELECT t.*, CASE WHEN t."quantity" + t."free" > 0 THEN round(t."total" / (t."quantity" + t."free"), 2) END AS "average" FROM (
        SELECT i."name" AS "item", i."code", i."unit", sum(l."quantity") AS "quantity", sum(l."freeQuantity") AS "free", sum(round(round(l."quantity" * l."price" * (1 - l."discountPercent" / 100), 2) * (1 + l."taxPercent" / 100), 2)) AS "total"
        FROM ${rows} JOIN goods_receipt_line l ON l."receiptId" = g."id" JOIN item i ON i."id" = l."itemId" ${where} GROUP BY i."id") t`;
    }
    return S`SELECT t."vendor", t."id", count(*) FILTER (WHERE t."received" IS NOT NULL) AS "invoices", coalesce(sum(t."received"), 0) AS "received", coalesce(sum(t."returned"), 0) AS "returned", coalesce(sum(t."received"), 0) - coalesce(sum(t."returned"), 0) AS "net" FROM (
        SELECT v."name" AS "vendor", v."id", g."total" AS "received", NULL::numeric AS "returned" FROM ${rows} ${where}
        UNION ALL SELECT v."name", v."id", NULL, r."total" FROM vendor_return r JOIN store s ON s."id" = r."storeId" JOIN vendor v ON v."id" = r."vendorId" WHERE s."branchId" = ${q.branchId}::uuid AND ${inPeriod(q, S`r."createdAt"`)}) t GROUP BY 1, 2`;
  },
  order: (by) => (by === "receipt" ? "1 DESC, 2" : "1, 2"),
};

export const pharmacyReports = [sales, profit, returns];
export const storeReports = [stockNow, stockPeriod, nearExpiry, belowMinimum, purchases];
