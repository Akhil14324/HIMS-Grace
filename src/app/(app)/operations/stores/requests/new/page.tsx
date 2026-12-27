import { randomUUID } from "node:crypto";
import type { Metadata } from "next";

import { AccessDenied } from "@/components/shared/access-denied";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { requireUser } from "@/modules/identity/service";
import { askForStock } from "@/modules/stores/actions";
import { LinesForm } from "@/modules/stores/components/lines-form";
import { here, NoStores, Section, StoresNav } from "@/modules/stores/components/parts";
import { givingStores, storesFor } from "@/modules/stores/service";

export const metadata: Metadata = { title: "New stock request" };

export default async function NewRequestPage() {
  await requireUser();
  const { actor, branch, sees } = await here();
  if (!sees) return <NoStores title="New stock request" />;
  const [mine, giving] = await Promise.all([storesFor(actor, "ask", branch.id), givingStores(actor, branch.id)]);
  if (!mine.length || !giving.length) return <AccessDenied title="New stock request" needs="Requests are made for a store of your own department." />;
  return (
    <>
      <PageHeader title="New stock request" description="For a department's own stock. Medicines for one patient are asked for from the ward's screen." />
      <StoresNav actor={actor} />
      <Section title="Request">
        <LinesForm action={askForStock} submit="Send request" hidden={{ requestKey: randomUUID() }} columns={[{ name: "quantity", label: "Quantity", number: true }]}>
          <SelectField label="For" name="toStoreId" defaultValue={mine.find((s) => s.kind === "DEPARTMENT")?.id}>{mine.filter((s) => s.kind !== "QUARANTINE").map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectField>
          <SelectField label="Ask" name="fromStoreId">{giving.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectField>
          <TextField label="Note" name="note" maxLength={300} className="w-64" />
        </LinesForm>
      </Section>
    </>
  );
}
