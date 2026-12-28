import Link from "next/link";

import { permits, type Actor } from "@/modules/access/service";

/** The billing screens that the role can open. */
export function BillingNav({ actor }: { actor: Actor }) {
  const links = [
    ["/billing", "Billing"],
    permits(actor, "visit", "create") && permits(actor, "billing", "create") && ["/billing/counter", "New visit"],
    ["/billing/dues", "Dues"],
    permits(actor, "approval", "read") && ["/billing/approvals", "Approvals"],
    permits(actor, "payment", "read") && ["/billing/cash", "Cash"],
    ["/billing/bills", "Bills"],
    permits(actor, "insurance", "read") && ["/insurance", "Insurance"],
    permits(actor, "finance", "read") && ["/billing/suppliers", "What we owe"],
  ].filter((l): l is string[] => !!l);
  return (
    <nav aria-label="Billing screens" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {links.map(([href, label]) => <Link key={href} className="underline" href={href}>{label}</Link>)}
    </nav>
  );
}

export const BILLING_ROLES = "Billing needs a role such as Receptionist, Cashier, Billing Executive or Billing Head.";
