import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { PageHeader } from "@/components/shared/page-header";
import { requireActor } from "@/modules/access/current";
import { branchesWith, permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { shownBranch } from "@/modules/organization/current";
import { Section } from "@/components/shared/sections";
import { rupees } from "@/modules/billing/money";
import { dayText } from "@/modules/consultation/policy";
import { FINANCE_ROLES, FinanceNav } from "@/modules/finance/components/parts";
import { payables } from "@/modules/finance/service";

export const metadata: Metadata = { title: "What we owe" };

export default async function SuppliersPage() {
  await requireUser();
  const actor = await requireActor();
  const branch = permits(actor, "finance", "read") ? await shownBranch(await branchesWith(actor, "finance", "read")) : null;
  if (!branch) return <AccessDenied title="What we owe" needs={FINANCE_ROLES} />;
  const { rows, owed, overdue } = await payables(actor, branch.id);
  return (
    <>
      <PageHeader title="What we owe" description={`Suppliers and other bills of ${branch.name}`}><FinanceNav actor={actor} /></PageHeader>
      <Section title={`${rupees(owed)} in all, ${rupees(overdue)} overdue`} note="Goods received are added by themselves, goods sent back are taken off. A payment that waits for approval is already taken off.">
        <table className="w-full text-left" aria-label="Suppliers"><thead><tr className="border-b">{["Paid to", "Open bills", "Oldest due", "Overdue", "Owed"].map((l, i) => <th key={l} scope="col" className={`py-1 font-medium ${i > 2 ? "text-right" : ""}`}>{l}</th>)}</tr></thead>
          <tbody>{rows.map((r) => <tr key={r.key} className="border-b last:border-0"><td className="py-1.5"><Link className="underline" href={r.vendorId ? `/billing/suppliers/${r.vendorId}` : "/billing/expenses"}>{r.payee}</Link></td><td>{r.bills}</td><td>{r.oldest ? dayText(r.oldest) : "—"}</td><td className={`text-right ${r.overdue.gt(0) ? "font-medium text-destructive" : ""}`}>{rupees(r.overdue)}</td><td className="text-right font-medium">{rupees(r.owed)}</td></tr>)}
            {!rows.length && <tr><td colSpan={5} className="py-2 text-muted-foreground">Nothing is owed.</td></tr>}</tbody></table>
      </Section>
    </>
  );
}
