import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { AccessDenied } from "@/components/shared/access-denied";
import { requireActor } from "@/modules/access/current";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requireUser();
  if (permits(await requireActor(), "setting", "update")) redirect("/administration/settings");
  return <AccessDenied title="Settings" needs="Settings are changed by administrators, under Administration." />;
}
