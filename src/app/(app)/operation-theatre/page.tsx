import type { Metadata } from "next";

import { SectionPlaceholder } from "@/components/shared/section-placeholder";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Operation Theatre" };

export default async function OperationTheatrePage() {
  await requireUser();
  return <SectionPlaceholder slug="operation-theatre" title="Operation Theatre" />;
}
