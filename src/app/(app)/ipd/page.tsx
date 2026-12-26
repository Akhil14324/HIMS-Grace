import type { Metadata } from "next";

import { SectionPlaceholder } from "@/components/shared/section-placeholder";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "IPD" };

export default async function IpdPage() {
  await requireUser();
  return <SectionPlaceholder slug="ipd" title="IPD" />;
}
