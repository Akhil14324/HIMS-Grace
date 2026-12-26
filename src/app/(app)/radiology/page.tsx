import type { Metadata } from "next";

import { SectionPlaceholder } from "@/components/shared/section-placeholder";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Radiology" };

export default async function RadiologyPage() {
  await requireUser();
  return <SectionPlaceholder slug="radiology" title="Radiology" />;
}
