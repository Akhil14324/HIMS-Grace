import type { Metadata } from "next";

import { SectionPlaceholder } from "@/components/shared/section-placeholder";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Billing" };

export default async function BillingPage() {
  await requireUser();
  return <SectionPlaceholder slug="billing" title="Billing" />;
}
