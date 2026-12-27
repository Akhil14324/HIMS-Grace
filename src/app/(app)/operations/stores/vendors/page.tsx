import type { Metadata } from "next";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { requireUser } from "@/modules/identity/service";
import { saveVendor } from "@/modules/stores/actions";
import { Empty, here, NoBuying, Section, StoresNav } from "@/modules/stores/components/parts";
import { listVendors, mayKeepLists } from "@/modules/stores/service";

export const metadata: Metadata = { title: "Vendors" };

interface Vendor { name: string; gstin: string | null; drugLicence: string | null; phone: string | null; paymentDays: number | null; isActive: boolean }
const Fields = ({ vendor }: { vendor?: Vendor }) => (
  <>
    <TextField label="Name" name="name" required maxLength={120} defaultValue={vendor?.name} className="w-64" />
    <TextField label="GST number" name="gstin" maxLength={15} defaultValue={vendor?.gstin ?? ""} />
    <TextField label="Drug licence" name="drugLicence" maxLength={60} defaultValue={vendor?.drugLicence ?? ""} />
    <TextField label="Phone" name="phone" type="tel" maxLength={20} defaultValue={vendor?.phone ?? ""} className="w-36" />
    <TextField label="Payment days" name="paymentDays" inputMode="numeric" defaultValue={vendor?.paymentDays ?? ""} className="w-24" />
    {vendor && <SelectField label="In use" name="isActive" defaultValue={String(vendor.isActive)}><option value="true">Yes</option><option value="false">Switched off</option></SelectField>}
  </>
);

export default async function VendorsPage() {
  await requireUser();
  const { actor, branch, sees, buys } = await here();
  if (!sees || !buys) return <NoBuying title="Vendors" />;
  const vendors = await listVendors(actor, { all: true, hospitalId: branch.hospital.id }), keeps = mayKeepLists(actor);
  return (
    <>
      <PageHeader title="Vendors" description={`Who ${branch.hospital.name} buys from`} />
      <StoresNav actor={actor} />
      {keeps && <Section title="New vendor"><ActionForm action={saveVendor} hidden={{ hospitalId: branch.hospital.id }} submit="Add vendor"><Fields /></ActionForm></Section>}
      <Section title={`${vendors.length} vendor${vendors.length === 1 ? "" : "s"}`}>
        {!vendors.length && <Empty>No vendor yet.</Empty>}
        <ul className="divide-y">{vendors.map((v) => (
          <li key={v.id} className="py-2">
            <div className="flex flex-wrap items-center gap-x-3"><span className="font-medium">{v.name}</span><span className="text-muted-foreground">{[v.gstin && `GST ${v.gstin}`, v.drugLicence && `Licence ${v.drugLicence}`, v.phone, v.paymentDays !== null && `Pays in ${v.paymentDays} days`].filter(Boolean).join(" · ")}</span>{!v.isActive && <Badge variant="outline">Switched off</Badge>}</div>
            {keeps && <details><summary className="cursor-pointer text-xs underline">Change</summary><div className="mt-2"><ActionForm keep key={v.version} action={saveVendor} hidden={{ id: v.id, version: v.version }} submit="Save" variant="outline"><Fields vendor={v} /></ActionForm></div></details>}
          </li>
        ))}</ul>
      </Section>
    </>
  );
}
