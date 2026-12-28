/** What waits for a person at a branch: one line for each kind of work, with how many. Worked out when asked, never stored. No names. */
import "server-only";

import { medicineRequestStates } from "@/modules/pharmacy/waiting";
import { holdsAt } from "@/modules/access/input";
import { grantsFor } from "@/modules/access/policy";
import { permits, type Actor } from "@/modules/access/service";
import { notesToSign } from "@/modules/consultation/service";
import { keepsBlood, waitingRequests } from "@/modules/blood/service";
import { concernsOfMine } from "@/modules/feedback/service";
import { paymentsToApprove } from "@/modules/finance/service";
import { countAdvice } from "@/modules/inpatient/service";
import { incomingReferrals } from "@/modules/referrals/service";
import { countLeave } from "@/modules/staff/service";
import { resultsReady } from "@/modules/results/service";
import { ordersToConfirm } from "@/modules/work/service";
import { getDb } from "@/server/db/client";

export interface Notice { title: string; count: number; href: string }

export async function noticesFor(actor: Actor, branch: { id: string; hospitalId: string }): Promise<Notice[]> {
  const target = { branchId: branch.id, hospitalId: branch.hospitalId };
  const may = (resource: Parameters<typeof permits>[1], action: Parameters<typeof permits>[2]) => permits(actor, resource, action, target);
  const here = (resource: Parameters<typeof grantsFor>[1], action: Parameters<typeof grantsFor>[2]) => grantsFor(actor.grants, resource, action).filter((g) => g.branchId === branch.id);
  const wanted: Promise<Notice>[] = [];
  const add = (allowed: boolean, title: string, href: string, count: () => Promise<number>) => { if (allowed) wanted.push(count().then((n) => ({ title, href, count: n }))); };

  add(may("approval", "approve"), "Approvals waiting", "/billing/approvals", () => getDb().approvalRequest.count({ where: { branchId: branch.id, status: "PENDING", requestedById: { not: actor.userId } } }));
  const doctor = here("encounter", "approve").length > 0;
  add(doctor, "Reports of your orders, last 3 days", "/opd", async () => (await resultsReady(actor)).length);
  add(doctor, "Referrals to answer", "/clinical", async () => (await incomingReferrals(actor)).length);
  add(doctor, "Orders to confirm", "/clinical", async () => (await ordersToConfirm(actor)).length);
  add(doctor, "Notes to sign", "/clinical", async () => (await notesToSign(actor)).length);
  add(here("dispensing", "update").length > 0, "Ward requests for medicines", "/pharmacy", () => getDb().medicineRequest.count({ where: { store: { branchId: branch.id }, status: { in: medicineRequestStates.toIssue } } }));
  const wards = here("admission", "update").flatMap((g) => g.departmentId ?? []);
  add(wards.length > 0, "Medicines to receive on the ward", "/ipd/ward", () => getDb().medicineRequest.count({ where: { departmentId: { in: wards }, status: { in: medicineRequestStates.toReceive } } }));
  add(may("admission", "create") && !doctor, "Patients advised to be admitted", "/ipd/admit", () => countAdvice(actor, branch.id));
  add(keepsBlood(actor, branch), "Blood requests", "/laboratory/blood", () => waitingRequests(branch.id));
  add(may("staff", "approve") || here("staff", "approve").length > 0, "Leave to decide", "/operations/staff/leave", () => countLeave(actor, branch));
  add(holdsAt(actor, "finance", "approve", branch), "Payments to approve", "/billing/supplier-payments", () => paymentsToApprove(actor, branch));
  add(true, "Complaints given to you", "/patients/feedback", () => concernsOfMine(actor, branch.id));
  return (await Promise.all(wanted)).filter((n) => n.count > 0);
}
