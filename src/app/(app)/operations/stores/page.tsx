import { redirect } from "next/navigation";

import { requireUser } from "@/modules/identity/service";

export default async function StoresPage() {
  await requireUser();
  redirect("/operations");
}
