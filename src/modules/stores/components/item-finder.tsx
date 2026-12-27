"use client";

import { useRouter } from "next/navigation";

import { ItemPicker } from "./item-picker";

/** Opens an item found by name. The words typed never reach the address. */
export function ItemFinder({ storeId }: { storeId?: string }) {
  const router = useRouter();
  return <ItemPicker label="Find an item" storeId={storeId} onPick={(i) => router.push(`/operations/stores/items/${i.id}`)} />;
}
