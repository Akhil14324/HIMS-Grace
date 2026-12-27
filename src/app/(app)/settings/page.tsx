import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { SectionPlaceholder } from "@/components/shared/section-placeholder";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requireUser();
  if (permits(await requireActor(), "setting", "update")) redirect("/administration/settings");
  return <SectionPlaceholder slug="settings" title="Settings" description="Settings are changed by administrators, under Administration." />;
}
