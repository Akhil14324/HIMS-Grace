import type { Metadata } from "next";

import { SectionPlaceholder } from "@/components/shared/section-placeholder";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Hospital Operations" };

export default async function OperationsPage() {
  await requireUser();
  return <SectionPlaceholder slug="operations" title="Hospital Operations" />;
}
