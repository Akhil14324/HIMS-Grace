/** What goes on a printed card or acknowledgement: the least that identifies the registration. */
import "server-only";

import { Invalid } from "@/modules/access/errors";
import type { Actor } from "@/modules/access/service";
import { recordAudit } from "@/modules/audit/service";
import { getDb } from "@/server/db/client";

import { actingBranch, by, writablePatient } from "./write";

export async function printDetails(actor: Actor, patientId: string, kind: "card" | "acknowledgement") {
  const patient = await writablePatient(actor, patientId);
  const branchId = await actingBranch(actor, "patient", "update", patientId);
  if (patient.status === "TEMPORARY") throw new Invalid("Complete the temporary record before printing.");
  const row = await getDb().patient.findUniqueOrThrow({
    where: { id: patientId },
    select: {
      uhid: true, givenName: true, familyName: true, createdAt: true,
      registeredBranch: { select: { name: true, hospital: { select: { name: true, code: true } } } },
    },
  });
  await recordAudit({ ...by(actor), action: "patient.print_view", outcome: "SUCCESS", entityType: "patient", entityId: patientId, patientId, branchId, metadata: { kind } });
  return {
    uhid: row.uhid,
    name: [row.givenName, row.familyName].filter(Boolean).join(" "),
    registeredOn: row.createdAt,
    branch: row.registeredBranch.name,
    hospital: row.registeredBranch.hospital.name,
    hospitalCode: row.registeredBranch.hospital.code,
  };
}
