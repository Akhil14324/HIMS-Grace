import type { Metadata } from "next";

import { SectionPlaceholder } from "@/components/shared/section-placeholder";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Emergency" };

export default async function EmergencyPage() {
  await requireUser();
  return <SectionPlaceholder slug="emergency" title="Emergency" />;
}
