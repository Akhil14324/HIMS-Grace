import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { Invalid } from "@/modules/access/errors";
import { AccessDenied as Refused, permits } from "@/modules/access/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";

export async function atCounter() {
  const actor = await requireActor(), branch = await shownBranch(await myBranches(actor));
  return { actor, branch: branch!, dispenses: !!branch && permits(actor, "dispensing", "create") };
}
export const NoPharmacy = ({ title }: { title: string }) => <AccessDenied title={title} needs="The pharmacy counter is open to the Pharmacist." />;
export const PharmacyNav = () => (
  <nav aria-label="Pharmacy" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
    {[["/pharmacy", "Waiting"], ["/pharmacy/sale", "Counter sale"], ["/pharmacy/sales", "Sales and dues"], ["/pharmacy/register", "H1 and X register"], ["/billing/cash", "My cash"], ["/operations", "Pharmacy stock"]].map(([href, label]) => <Link key={href} className="underline" href={href}>{label}</Link>)}
  </nav>
);
/** The message of a refusal the page can show, or null for a record that is not open. */
export async function orWhy<T>(work: Promise<T>): Promise<{ value: T | null; why: string }> {
  try { return { value: await work, why: "" }; } catch (error) {
    if (error instanceof Refused || error instanceof Invalid) return { value: null, why: error instanceof Invalid ? error.message : "This is not open to your role." };
    throw error;
  }
}
