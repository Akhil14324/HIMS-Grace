import type { Metadata } from "next";

import { SectionPlaceholder } from "@/components/shared/section-placeholder";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Pharmacy" };

export default async function PharmacyPage() {
  await requireUser();
  return <SectionPlaceholder slug="pharmacy" title="Pharmacy" />;
}
