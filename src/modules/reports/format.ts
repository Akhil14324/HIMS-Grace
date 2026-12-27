/** Values as people read them, and as a spreadsheet does. Pure. */
import type { Column } from "./define";

const isoDay = (value: Date) => value.toISOString().slice(0, 10);
const plain = (value: unknown) => String(value).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
/** Exact to the paisa, however large: grouped as text, never through a floating-point number. */
export function rupeeText(value: unknown): string {
  const [whole, part = ""] = String(value).replace("-", "").split(".");
  const grouped = whole.replace(/(\d)(?=(\d\d)+\d$)/g, "$1,");
  return `${/^-/.test(String(value)) && /[1-9]/.test(String(value)) ? "-" : ""}₹${grouped}.${part.padEnd(2, "0").slice(0, 2)}`;
}

/** SETTLED or IN_PROGRESS as words. Names and numbers with other letters or digits are left alone. */
const words = (value: string) => (/^[A-Z]+(_[A-Z]+)+$/.test(value) || CODES.has(value) ? value.charAt(0) + value.slice(1).toLowerCase().replaceAll("_", " ") : value);
const CODES = new Set(["ADVANCE", "SETTLEMENT", "REFUND", "CASH", "CARD", "BANK", "CHEQUE", "INSURANCE", "COMPANY", "SCHEME", "SELF", "OPEN", "CLOSED", "OUTPATIENT", "INPATIENT", "EMERGENCY", "FIRST", "CROSS", "PLANNED", "COMPLETED", "CANCELLED",
  "ADMITTED", "DISCHARGED", "CURED", "IMPROVED", "REFERRED", "ABSCONDED", "DIED", "BOOKED", "RECOVERY", "FALL", "OTHER", "ADMISSION", "BED", "CONSULTATION", "INVESTIGATION", "SERVICE", "PHARMACY", "CONSUMABLE", "SURGERY", "PACKAGE"]);

export function shown(value: unknown, type: Column["type"], timeZone: string): string {
  if (value === null || value === undefined || value === "") return "—";
  switch (type) {
    case "money": return rupeeText(value);
    case "number": return Number(value).toLocaleString("en-IN", { maximumFractionDigits: 3 });
    case "date": return (value as Date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
    case "time": return (value as Date).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });
    default: return words(String(value));
  }
}

function forFile(value: unknown, type: Column["type"], timeZone: string): string {
  if (value === null || value === undefined) return "";
  switch (type) {
    case "money": { const [whole, part = ""] = String(value).split("."); return `${whole}.${part.padEnd(2, "0")}`; }
    case "number": return String(value).includes(".") ? plain(value) : String(value);
    case "date": return isoDay(value as Date);
    // The Swedish form is year-month-day hours:minutes, which spreadsheets read as a date.
    case "time": return (value as Date).toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone });
    default: return words(String(value));
  }
}

/** A spreadsheet runs text that starts like a formula, so such text gets a leading apostrophe. Numbers may be below zero. */
const safe = (text: string) => (/^[\s\u0000-\u001f]*[=+\-@\uff1d\uff0b\uff0d\uff20]|^[\t\r\n]/.test(text) ? `'${text}` : text);
const cell = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

export const csvLine = (texts: string[]) => `${texts.map((t) => cell(safe(t))).join(",")}\r\n`;
export const csvRow = (row: Record<string, unknown>, columns: Column[], timeZone: string) =>
  `${columns.map((c) => { const text = forFile(row[c.key], c.type, timeZone); return cell(c.type === "text" ? safe(text) : text); }).join(",")}\r\n`;
