/** Words, dates and arithmetic of the stores. Pure: the screens use it too. */
export const ORDER_LABEL = { DRAFT: "Draft", SUBMITTED: "Waiting for approval", APPROVED: "Approved", RECEIVED: "Received", CANCELLED: "Cancelled" } as const;
export const REQUEST_LABEL = { REQUESTED: "Requested", PART_ISSUED: "Partly issued", ISSUED: "Issued", RECEIVED: "Received", CANCELLED: "Cancelled" } as const;
export const COUNT_LABEL = { DRAFT: "Counting", SUBMITTED: "Waiting for approval", APPROVED: "Approved", REJECTED: "Refused" } as const;
export const STORE_LABEL = { CENTRAL: "Main store", PHARMACY: "Pharmacy", DEPARTMENT: "Department", QUARANTINE: "Not for sale" } as const;
export const MOVEMENT_LABEL = {
  RECEIPT: "Received from vendor", RECEIPT_REVERSAL: "Receipt cancelled", ISSUE_OUT: "Sent out", ISSUE_IN: "Came in", SALE: "Given to a patient or customer",
  SALE_RETURN: "Returned by a patient or customer", CONSUMPTION: "Used for a patient", CONSUMPTION_REVERSAL: "Use corrected", VENDOR_RETURN: "Returned to vendor",
  COUNT_GAIN: "Found in a count", COUNT_LOSS: "Missing in a count, or destroyed", OPENING: "Opening stock",
} as const;
export const SCHEDULES = ["NONE", "H", "H1", "X"] as const;
export const SCHEDULE_LABEL = { NONE: "None", H: "Schedule H", H1: "Schedule H1", X: "Schedule X" } as const;

/** Item yes/no fields, with the words the form shows. */
export const ITEM_FLAGS = [
  ["isMedicine", "Medicine"], ["isSellable", "May be sold or charged"], ["hasExpiry", "Has an expiry date"], ["discountAllowed", "Discount allowed"],
  ["isAntibiotic", "Antibiotic"], ["isHighRisk", "High risk: a second person checks"], ["isLookAlike", "Looks or sounds like another"], ["keepCold", "Keep cold"],
  ["isRestricted", "Only some doctors may prescribe it"], ["isEmergencyStock", "Emergency stock"],
] as const;
export type ItemFlag = (typeof ITEM_FLAGS)[number][0];

const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0));

/** "08/2027", "8/27", "2027-08" (the last day of that month) or "2027-08-15". Null when it is none of these. */
export function parseExpiry(typed: string): Date | null {
  const value = typed.trim();
  const full = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (full) {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? date : null;
  }
  const first = /^(\d{1,2})[/-](\d{4}|\d{2})$/.exec(value), second = /^(\d{4})-(\d{1,2})$/.exec(value);
  const [year, month] = first ? [Number(first[2]), Number(first[1])] : second ? [Number(second[1]), Number(second[2])] : [0, 0];
  if (month < 1 || month > 12) return null;
  return lastDay(year < 100 ? year + 2000 : year, month);
}

/** Month and year, as on the pack; the full date when it is not the end of a month. */
export function expiryText(value: Date | string | null): string {
  if (!value) return "No expiry";
  const date = new Date(value);
  const month = `${String(date.getUTCMonth() + 1).padStart(2, "0")}/${date.getUTCFullYear()}`;
  return date.getTime() === lastDay(date.getUTCFullYear(), date.getUTCMonth() + 1).getTime() ? month : `${String(date.getUTCDate()).padStart(2, "0")}/${month}`;
}

/** Today as a date without a time, the way expiry dates are kept. India's day, like the database's own check. */
export const today = (now = new Date()) => new Date(new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10));

/** A quantity without needless zeros. */
export const amount = (value: { toString(): string } | number) => Number(value).toLocaleString("en-IN", { maximumFractionDigits: 3 });

export const dateText = (value: Date) => value.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
export const itemText = (item: { name: string; strength?: string | null; form?: string | null }) =>
  [item.name, item.strength && !item.name.includes(item.strength) ? item.strength : null].filter(Boolean).join(" ");

/** Shares a quantity over batches given soonest-to-expire first. What cannot be met is left out. */
export function share<T extends { quantity: number }>(batches: T[], wanted: number): { batch: T; quantity: number }[] {
  const picked: { batch: T; quantity: number }[] = [];
  let left = wanted;
  for (const batch of batches) {
    const quantity = Math.round(Math.min(left, batch.quantity) * 1000) / 1000;
    if (quantity <= 0) continue;
    picked.push({ batch, quantity });
    left -= quantity;
  }
  return picked;
}
