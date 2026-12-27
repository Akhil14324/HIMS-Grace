import { randomUUID } from "node:crypto";
import type { Metadata } from "next";

import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { permits } from "@/modules/access/service";
import { requireUser } from "@/modules/identity/service";
import { moveBetween } from "@/modules/stores/actions";
import { LinesForm } from "@/modules/stores/components/lines-form";
import { Empty, here, NoStores, one, Saved, Section, StoreChoice, StoresNav } from "@/modules/stores/components/parts";
import { branchStores, givingStores, storesFor } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Move stock" };

export default async function MovePage({ searchParams }: PageProps<"/operations/stores/move">) {
  await requireUser();
  const { actor, branch, sees } = await here();
  if (!sees) return <NoStores title="Move stock" />;
  const asked = await searchParams, changes = permits(actor, "stock", "update");
  const [mine, others] = await Promise.all([storesFor(actor, changes ? "update" : "ask", branch.id), changes ? branchStores(actor, branch.id) : givingStores(actor, branch.id)]);
  const from = mine.find((s) => s.id === one(asked.store)) ?? mine[0], to = others.filter((s) => s.id !== from?.id);
  return (
    <>
      <PageHeader title="Move stock" description={changes ? "Issue to another store, send back, or put goods aside that may not be sold" : "Send items back to the main store or the pharmacy"} />
      <StoresNav actor={actor} />
      {one(asked.saved) && <Saved>Saved. The stock has moved.</Saved>}
      {!from || !to.length ? <Empty>No store of this branch that you may take stock from.</Empty> : (
        <>
          <StoreChoice stores={mine} value={from.id} label="From" />
          <Section title={`From ${from.name}`} note="Expired or recalled goods can only go to a store that is not for sale.">
            <LinesForm key={from.id} action={moveBetween} submit="Move" storeId={from.id} batches="all" hidden={{ requestKey: randomUUID(), fromStoreId: from.id }} columns={[{ name: "quantity", label: "Quantity", number: true }]}>
              <SelectField label="To" name="toStoreId">{to.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectField>
              <TextField label="Reason" name="reason" required maxLength={300} className="w-64" />
            </LinesForm>
          </Section>
        </>
      )}
    </>
  );
}
