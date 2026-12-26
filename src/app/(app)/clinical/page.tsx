import type { Metadata } from "next";

import { SectionPlaceholder } from "@/components/shared/section-placeholder";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Clinical Management" };

export default async function ClinicalPage() {
  await requireUser();
  return <SectionPlaceholder slug="clinical" title="Clinical Management" />;
}
