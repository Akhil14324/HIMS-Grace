import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader } from "@/components/shared/page-header";
import { dateTimeIn } from "@/modules/appointments/policy";
import { OpenCounterForm } from "@/modules/billing/components/open-counter";
import { requireUser } from "@/modules/identity/service";
import { atCounter, NoPharmacy, orWhy, PharmacyNav } from "@/modules/pharmacy/components/parts";
import { SaleForm } from "@/modules/pharmacy/components/sale-form";
import { countersFor, startSale } from "@/modules/pharmacy/service";
import { Empty, one, Section, StoreChoice } from "@/modules/stores/components/parts";

export const metadata: Metadata = { title: "Pharmacy sale" };

export default async function SalePage({ searchParams }: PageProps<"/pharmacy/sale">) {
  await requireUser();
  const { actor, branch, dispenses } = await atCounter();
  if (!dispenses) return <NoPharmacy title="Pharmacy sale" />;
  const asked = await searchParams, prescriptionId = one(asked.prescription), patientId = one(asked.patient);
  const stores = await countersFor(actor, branch.id), store = stores.find((s) => s.id === one(asked.store)) ?? stores[0];
  const { value: start, why } = store ? await orWhy(startSale(actor, store.id, { prescriptionId, patientId })) : { value: null, why: "No pharmacy store of this branch is open to you." };
  if (!start) return <><PageHeader title="Pharmacy sale" description="This cannot be opened." /><PharmacyNav /><p role="alert" className="text-sm">{why}</p></>;
  const { patient, prescription } = start;
  return (
    <>
      <PageHeader title={patient ? `${patient.name} · ${patient.uhid}` : "Counter sale"} description={prescription ? `Prescription ${prescription.number} by ${prescription.doctor}${prescription.issuedAt ? `, ${dateTimeIn(prescription.issuedAt, branch.timezone)}` : ""}` : `From ${start.store.name}`} />
      <PharmacyNav />
      {stores.length > 1 && !prescription && !patient && <StoreChoice stores={stores} value={store.id} label="Sell from" />}
      {patient && (
        <p className="text-sm">
          <span className="font-medium">Allergies: </span>
          {start.allergies.length ? <span className="text-destructive">{start.allergies.map((a) => [a.substance, a.reaction].filter(Boolean).join(" (") + (a.reaction ? ")" : "")).join(", ")}</span> : patient.allergiesAsked ? "none recorded." : "never asked. Ask the patient."}
        </p>
      )}
      {"stopped" in start && start.stopped.length > 0 && <p role="alert" className="text-sm text-destructive">Stopped by the doctor, do not give: {start.stopped.join(", ")}.</p>}
      {!start.counterOpen && !start.stay && <details className="text-sm"><summary className="cursor-pointer">Your cash counter is closed. Open it to take cash.</summary><div className="mt-2"><OpenCounterForm branchId={branch.id} /></div></details>}
      {prescription && !start.lines.length && <Empty>Nothing on this prescription is to be given.</Empty>}
      {!patient && <p className="text-sm text-muted-foreground">For a customer who is not a patient here. <Link className="underline" href="/pharmacy">Find a patient or prescription</Link></p>}
      <Section title="Give" note="The batch that expires first is filled in.">
        <SaleForm
          key={prescription?.id ?? patient?.id ?? store.id} storeId={store.id} requestKey={randomUUID()} patient={patient} prescriptionId={prescription?.id ?? null} lines={start.lines} checkers={start.checkers} secondCheck={start.secondCheck} onRunningBill={!!start.stay}
          allergyFamilies={start.allergyFamilies}
          allergies={start.allergies.map((a) => ({ substance: a.substance, genericName: a.genericName, reaction: a.reaction }))}
        />
      </Section>
    </>
  );
}
