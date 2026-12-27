/** Every administration screen, what it is for and who may open it. Pure. */
import type { Action, Resource } from "@/modules/access/catalogue";

export interface AdminLink {
  href: string;
  title: string;
  about: string;
  /** Other words people search for. */
  words?: string;
  needs: [Resource, Action];
  /** Only for roles that cover the whole installation. */
  installation?: boolean;
}

export const ADMIN_LINKS: { group: string; links: AdminLink[] }[] = [
  { group: "People", links: [
    { href: "/administration/users", title: "Users and roles", about: "Accounts, passwords, employee IDs, roles and doctors' details", words: "password reset doctor registration number phone email deactivate", needs: ["user", "read"] },
    { href: "/administration/roles", title: "Role permissions", about: "What each role may see and do", words: "access rights matrix", needs: ["user", "update"], installation: true },
    { href: "/administration/audit", title: "Audit log", about: "Who did what, and when", words: "history security export", needs: ["audit-log", "read"] },
  ] },
  { group: "Rules", links: [
    { href: "/administration/settings", title: "Settings", about: "Every rule the hospital may choose", words: "rules options", needs: ["setting", "update"] },
    { href: "/administration/approval-limits", title: "Approval limits", about: "Who may approve a discount, a refund or dues, and up to how much", words: "concession refund due credit", needs: ["setting", "update"] },
    { href: "/administration/consent", title: "Consent wording", about: "Privacy notice and consent texts", needs: ["organisation", "create"] },
  ] },
  { group: "Money", links: [
    { href: "/administration/prices", title: "Prices", about: "Price lists, and prices of services and packages from a date", words: "price list tariff rate charges cost", needs: ["price", "update"] },
    { href: "/administration/fees", title: "Doctors' fees and shares", about: "Consultation fee and share for each kind of visit", words: "consultation fee percent share", needs: ["price", "update"] },
    { href: "/administration/payers", title: "Payers", about: "Insurers, companies and schemes, their discount and share", words: "insurance tpa company scheme letter", needs: ["price", "update"] },
    { href: "/administration/packages", title: "Packages", about: "What each package covers", words: "health check surgery package", needs: ["price", "update"] },
  ] },
  { group: "Hospital", links: [
    { href: "/administration/organisation", title: "Hospitals, branches and departments", about: "Names, addresses, GST numbers, wards, theatres and rooms", words: "location ward theatre address phone gstin letterhead team", needs: ["organisation", "create"] },
    { href: "/administration/beds", title: "Beds", about: "Bed types, daily charges and beds", words: "ward room icu", needs: ["organisation", "create"] },
    { href: "/administration/referrers", title: "Referring doctors and hospitals", about: "Who sends patients", words: "referral referrer", needs: ["organisation", "create"] },
  ] },
  { group: "Services and clinical lists", links: [
    { href: "/administration/services", title: "Services", about: "Names, bill heading, tax and what may change at the counter", words: "tax gst heading test procedure", needs: ["catalogue", "create"] },
    { href: "/administration/tests", title: "Laboratory tests", about: "Sample, report lines and normal ranges", words: "reference range critical unit parameter sample", needs: ["catalogue", "create"] },
    { href: "/administration/surgeries", title: "Surgeries", about: "Which surgeries can be booked, their usual length and anaesthesia", words: "operation theatre procedure ot", needs: ["catalogue", "create"] },
    { href: "/administration/medicines", title: "Medicine safety", about: "Medicines that clash, and who may prescribe restricted ones", words: "interaction restricted prescriber drug", needs: ["catalogue", "create"] },
    { href: "/administration/diagnosis-codes", title: "Diagnosis codes", about: "The codes doctors choose from", words: "icd", needs: ["catalogue", "create"] },
    { href: "/administration/modules", title: "Modules", about: "Which modules are switched on", needs: ["catalogue", "create"] },
    { href: "/administration/routing", title: "Department routes", about: "Where each request goes", needs: ["catalogue", "update"] },
    { href: "/administration/requests", title: "Requests not routed", about: "Requests waiting for a department", needs: ["catalogue", "update"] },
  ] },
  { group: "Printing and files", links: [
    { href: "/administration/templates", title: "Report and print templates", about: "Report wording, and the lines above and below printed papers", words: "letterhead header footer radiology bill receipt", needs: ["setting", "update"] },
    { href: "/administration/import", title: "Load from a file", about: "Prices, services, items and doctors' fees from a CSV file", words: "import excel csv upload", needs: ["price", "update"] },
  ] },
];

/** Every word typed must be somewhere in the text. */
export const found = (typed: string, ...texts: (string | undefined)[]) => {
  const all = texts.filter(Boolean).join(" ").toLowerCase();
  return typed.toLowerCase().split(/\s+/).every((word) => all.includes(word));
};
