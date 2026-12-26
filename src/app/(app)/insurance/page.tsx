import type { Metadata } from "next";

import { SectionPlaceholder } from "@/components/shared/section-placeholder";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Insurance" };

export default async function InsurancePage() {
  await requireUser();
  return <SectionPlaceholder slug="insurance" title="Insurance" />;
}
