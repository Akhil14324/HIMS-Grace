import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { PageHeader } from "@/components/shared/page-header";
import { requireUser } from "@/modules/identity/service";
import { here, ItemForm, Section, StoresNav } from "@/modules/stores/components/parts";
import { listCategories, mayKeepLists } from "@/modules/stores/service";

export const metadata: Metadata = { title: "New item" };

export default async function NewItemPage() {
  await requireUser();
  const { actor, sees } = await here();
  if (!sees || !mayKeepLists(actor)) return <AccessDenied title="New item" needs="Items are added by the Store Keeper and administrators." />;
  return (
    <>
      <PageHeader title="New item" description="Every quantity and price of an item is for one unit, such as one tablet." />
      <StoresNav actor={actor} />
      <Section title="Details"><ItemForm categories={await listCategories(actor)} /></Section>
    </>
  );
}
