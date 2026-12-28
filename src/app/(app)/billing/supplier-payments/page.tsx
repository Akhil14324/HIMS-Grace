import type { Metadata } from "next";


import { AccessDenied } from "@/components/shared/access-denied";
import { PageHeader } from "@/components/shared/page-header";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { Section } from "@/components/shared/sections";
import { FINANCE_ROLES, FinanceNav, PaymentList } from "@/modules/finance/components/parts";
import { supplierPayments } from "@/modules/finance/service";

export const metadata: Metadata = { title: "Payments to suppliers" };

export default async function SupplierPaymentsPage() {
  await requireUser();
  const actor = await requireActor();
  const branch = permits(actor, "finance", "read") ? await shownBranch(await branchesWith(actor, "finance", "read")) : null;
  if (!branch) return <AccessDenied title="Payments to suppliers" needs={FINANCE_ROLES} />;
  const rows = await supplierPayments(actor, branch.id), waiting = rows.filter((r) => r.status === "REQUESTED");
  return (
    <>
      <PageHeader title="Payments to suppliers" description="One person enters a payment, another approves it."><FinanceNav actor={actor} /></PageHeader>
      <Section title={`Waiting for approval (${waiting.length})`}><PaymentList rows={waiting} empty="Nothing is waiting." /></Section>
      <Section title="Decided"><PaymentList rows={rows.filter((r) => r.status !== "REQUESTED")} empty="None yet." /></Section>
    </>
  );
}
