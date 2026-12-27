import { Badge } from "@/components/ui/badge";
import { permits, type Actor } from "@/modules/access/service";
import { sum } from "@/modules/billing/money";
import { accountsOfPatient } from "@/modules/billing/views";
import { ageText } from "@/modules/patients/policy";
import type { getPatient } from "@/modules/patients/service";

import { owesText } from "./care-tabs";

export const ALLERGY_STATUS = { NOT_ASKED: "Not asked yet", NONE_KNOWN: "No known allergies", RECORDED: "Allergies recorded" };

/** Who this is, always in sight while the record is read: name, age, sex, ID, allergies, and money for those who may see it. */
export async function PatientHeader({ actor, patient }: { actor: Actor; patient: NonNullable<Awaited<ReturnType<typeof getPatient>>> }) {
  const accounts = permits(actor, "billing", "read") ? await accountsOfPatient(actor, patient.id) : null;
  const age = patient.dateOfBirth ? `${ageText(patient.dateOfBirth, patient.deceasedAt ?? new Date())}${patient.dobEstimated ? " (estimated)" : ""}` : "age unknown";
  const allergies = patient.history?.allergies.map((a) => a.substance).join(", ");
  return (
    <section aria-label="Patient" className="sticky top-14 z-10 flex flex-wrap items-start justify-between gap-x-6 gap-y-2 border-b bg-background py-2">
      <div>
        <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight">
          {[patient.title, patient.givenName, patient.familyName].filter(Boolean).join(" ")}
          {patient.isVip && <Badge variant="secondary">VIP</Badge>}
          {patient.status !== "ACTIVE" && <Badge variant="outline">{patient.status.toLowerCase()}</Badge>}
        </h1>
        <p className="text-sm text-muted-foreground">{patient.uhid} · {patient.sex.toLowerCase()} · {age}{patient.mergedUhids.length ? ` · also ${patient.mergedUhids.join(", ")}` : ""}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant={patient.allergyStatus === "RECORDED" ? "destructive" : "outline"}>{patient.allergyStatus === "NOT_ASKED" ? "Allergies not asked" : allergies ? `Allergic to ${allergies}` : ALLERGY_STATUS[patient.allergyStatus]}</Badge>
        {accounts && <Badge variant="outline">{accounts.find((a) => a.status === "OPEN")?.payer ?? "Pays themselves"}</Badge>}
        {accounts && <Badge variant="outline">{owesText(sum(accounts.map((a) => a.owes)))}</Badge>}
      </div>
    </section>
  );
}
