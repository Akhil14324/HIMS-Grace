import type { Metadata } from "next";

import { SectionPlaceholder } from "@/components/shared/section-placeholder";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "ICU" };

export default async function IcuPage() {
  await requireUser();
  return <SectionPlaceholder slug="icu" title="ICU" />;
}
