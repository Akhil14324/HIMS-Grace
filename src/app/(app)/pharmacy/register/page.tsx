import type { Metadata } from "next";
import Link from "next/link";

import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/modules/identity/service";
import { atCounter, NoPharmacy, PharmacyNav } from "@/modules/pharmacy/components/parts";
import { RegisterTable } from "@/modules/pharmacy/components/register-table";
import { registerDates } from "@/modules/pharmacy/dates";
import { medicineRegister } from "@/modules/pharmacy/service";
import { Empty, Section } from "@/modules/stores/components/parts";

export const metadata: Metadata = { title: "Medicine register" };

export default async function RegisterPage({ searchParams }: PageProps<"/pharmacy/register">) {
  await requireUser();
  const { actor, branch, dispenses } = await atCounter();
  if (!dispenses) return <NoPharmacy title="Medicine register" />;
  const { from, to, schedule, range } = registerDates(await searchParams, branch.timezone), rows = await medicineRegister(actor, branch.id, range);
  return (
    <>
      <PageHeader title={`Schedule ${schedule} register`} description="Filled in from the sales. Keep it for three years."><Link prefetch={false} className="text-sm underline" href={`/print/pharmacy/register?schedule=${schedule}&from=${from}&to=${to}`}>Print</Link></PageHeader>
      <PharmacyNav />
      <form className="flex flex-wrap items-end gap-2"><SelectField label="Schedule" name="schedule" defaultValue={schedule}><option value="H1">Schedule H1</option><option value="X">Schedule X</option></SelectField><TextField label="From" name="from" type="date" defaultValue={from} className="w-40" /><TextField label="To" name="to" type="date" defaultValue={to} className="w-40" /><Button type="submit" size="sm" variant="outline">Show</Button></form>
      <Section title={`${rows.length} line${rows.length === 1 ? "" : "s"}`} note={rows.length === 1000 ? "Only the first 1000 are shown. Choose fewer days." : undefined}>{rows.length ? <div className="overflow-x-auto"><RegisterTable rows={rows} zone={branch.timezone} /></div> : <Empty>None was given out between these dates.</Empty>}</Section>
    </>
  );
}
