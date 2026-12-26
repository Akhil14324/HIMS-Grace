import type { Metadata } from "next";

import { SectionPlaceholder } from "@/components/shared/section-placeholder";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Laboratory" };

export default async function LaboratoryPage() {
  await requireUser();
  return <SectionPlaceholder slug="laboratory" title="Laboratory" />;
}
