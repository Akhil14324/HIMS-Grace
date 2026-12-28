/** Counts printed copies. The second and later ones are marked Duplicate. */
import "server-only";

import { Invalid } from "@/modules/access/errors";
import type { Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { settingOf } from "@/modules/settings/service";
import { imageOf } from "@/modules/images/service";
import { getDb } from "@/server/db/client";
import { lock } from "@/server/db/lock";

export const PRINT_KINDS = {
  bill: "Bill", "detailed-bill": "Detailed bill", receipt: "Receipt", "op-card": "OP card", prescription: "Prescription", "lab-report": "Laboratory report", "radiology-report": "Radiology report",
  "discharge-summary": "Discharge summary", "admission-form": "Admission form", "credit-note": "Credit note", estimate: "Estimate", label: "Medicine label", "sample-label": "Sample label", "form-f": "Form F", "medico-legal": "Medico-legal case",
  "purchase-order": "Purchase order", "issue-slip": "Medicine issue slip", "medicine-register": "Medicine register",
  "theatre-list": "Theatre list", "consent-form": "Consent form", "theatre-note": "Theatre note",
  "blood-slip": "Blood slip", "payment-voucher": "Payment voucher",
  report: "Report",
} as const;
export type PrintKind = keyof typeof PRINT_KINDS;

/** Money papers are limited in number; a report or prescription may be printed as often as needed. */
const LIMITED: PrintKind[] = ["bill", "detailed-bill", "receipt", "credit-note"];

/** The caller has checked that the person may see it. Returns 1 for the original. */
export async function countCopy(actor: Actor, kind: PrintKind, entityId: string, about: { patientId?: string | null; branchId: string }): Promise<number> {
  return getDb().$transaction(async (tx) => {
    await lock(tx, `print:${kind}:${entityId}`);
    const copies = await tx.printedDocument.count({ where: { kind, entityId } });
    if (LIMITED.includes(kind) && copies > await settingOf("billing.maxDuplicates", { branchId: about.branchId }, tx)) {
      throw new Invalid("No more duplicates of this may be printed. An administrator sets the number.");
    }
    await tx.printedDocument.create({ data: { kind, entityId, patientId: about.patientId, copyNumber: copies + 1, createdById: actor.userId } });
    await recordAudit({
      action: `print.${kind}`, outcome: "SUCCESS", entityType: "printed_document", entityId, patientId: about.patientId, branchId: about.branchId,
      actorId: actor.userId, sessionId: actor.sessionId, requestId: actor.requestId, metadata: { copy: copies + 1 },
    }, tx);
    return copies + 1;
  });
}

export interface Letterhead {
  hospital: string;
  branch: string;
  address: string | null;
  phone: string | null;
  gstin: string | null;
  /** Lines an administrator put above and below. */
  header: string | null;
  footer: string | null;
  logoId: string | null;
}

export async function letterheadOf(branchId: string, kind: PrintKind): Promise<Letterhead> {
  const branch = await getDb().branch.findUniqueOrThrow({ where: { id: branchId }, select: { name: true, address: true, phone: true, gstin: true, hospital: { select: { id: true, name: true } } } });
  const template = await getDb().printTemplate.findFirst({ where: { hospitalId: branch.hospital.id, kind, isActive: true }, orderBy: { version: "desc" } });
  const layout = (template?.layout ?? {}) as { header?: string; footer?: string };
  return { hospital: branch.hospital.name, branch: branch.name, address: branch.address, phone: branch.phone, gstin: branch.gstin, header: layout.header ?? null, footer: layout.footer ?? null, logoId: await imageOf({ hospitalId: branch.hospital.id }) };
}
