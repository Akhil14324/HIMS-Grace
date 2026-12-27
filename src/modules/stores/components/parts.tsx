import Link from "next/link";

import { AccessDenied } from "@/components/shared/access-denied";
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor } from "@/modules/access/current";
import { permits, type Actor } from "@/modules/access/service";
import { shownBranch } from "@/modules/organization/current";
import { myBranches } from "@/modules/organization/service";

import { saveItem } from "../actions";
import { ITEM_FLAGS, SCHEDULE_LABEL } from "../policy";

export const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);

/** The signed-in person and the branch shown, for a page of the stores. */
export async function here() {
  const actor = await requireActor();
  const branch = await shownBranch(await myBranches(actor));
  return { actor, branch: branch!, sees: !!branch && permits(actor, "stock", "read"), buys: !!branch && (permits(actor, "stock", "create") || permits(actor, "stock", "approve")) };
}

export const NoStores = ({ title }: { title: string }) => <AccessDenied title={title} needs="The stores are open to the Store Keeper, Pharmacist, Nurse and Hospital Admin." />;
export const NoBuying = ({ title }: { title: string }) => <AccessDenied title={title} needs="Orders, deliveries and prices are open to the Store Keeper, Pharmacist and Hospital Admin." />;

export function StoresNav({ actor }: { actor: Actor }) {
  const buys = permits(actor, "stock", "create") || permits(actor, "stock", "approve");
  const links = [
    ["/operations", "Needs action"], ["/operations/stores/stock", "Stock"], ["/operations/stores/requests", "Requests"], ["/operations/stores/items", "Items"],
    ...(buys ? [["/operations/stores/orders", "Orders"], ["/operations/stores/receipts", "Goods received"]] : []), ["/operations/stores/move", "Move stock"],
    ...(buys ? [["/operations/stores/vendor-returns", "Vendor returns"], ["/operations/stores/counts", "Counts"], ["/operations/stores/vendors", "Vendors"]] : []), ["/operations/stores/recalls", "Recalls"],
  ];
  return <nav aria-label="Stores" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">{links.map(([href, label]) => <Link key={href} className="underline" href={href}>{label}</Link>)}</nav>;
}

export function Section({ title, note, children }: { title: React.ReactNode; note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle>{note && <CardDescription>{note}</CardDescription>}</CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">{children}</CardContent>
    </Card>
  );
}

export const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;
export const Saved = ({ children }: { children: React.ReactNode }) => <p role="status" className="rounded-md border bg-muted px-3 py-2 text-sm">{children}</p>;

export function Pager({ page, more, href }: { page: number; more: boolean; href: (page: number) => string }) {
  if (page === 1 && !more) return null;
  return (
    <nav aria-label="Pages" className="flex gap-4 text-sm">
      {page > 1 && <Link className="underline" href={href(page - 1)}>Previous</Link>}<span>Page {page}</span>{more && <Link className="underline" href={href(page + 1)}>Next</Link>}
    </nav>
  );
}

const TONE: Record<string, "default" | "secondary" | "destructive" | "outline"> = { SUBMITTED: "default", REQUESTED: "default", PART_ISSUED: "default", CANCELLED: "destructive", REJECTED: "destructive", DRAFT: "outline" };
export const Status = ({ value, labels }: { value: string; labels: Record<string, string> }) => <Badge variant={TONE[value] ?? "secondary"}>{labels[value]}</Badge>;

/** Two buttons: yes, or no with a reason. */
export function Decide({ action, id, version, yes = "Approve", no = "Refuse", reason = "reason", needsReason = true }: {
  action: React.ComponentProps<typeof ActionForm>["action"]; id: string; version: number; yes?: string; no?: string; reason?: string; needsReason?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-end gap-4">
      <ActionForm action={action} hidden={{ id, version, decision: "approve" }} submit={yes} />
      <ActionForm action={action} hidden={{ id, version, decision: "refuse" }} submit={no} variant="outline">{needsReason && <TextField label="Reason" name={reason} required maxLength={300} />}</ActionForm>
    </div>
  );
}

/** Chooses a store by its place in the address: an ID, never typed words. */
export function StoreChoice({ stores, value, label = "Store", name = "store", children }: { stores: { id: string; name: string }[]; value?: string; label?: string; name?: string; children?: React.ReactNode }) {
  return (
    <form className="flex flex-wrap items-end gap-2" key={value}>
      <SelectField label={label} name={name} defaultValue={value}>{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectField>
      {children}<Button type="submit" size="sm" variant="outline">Show</Button>
    </form>
  );
}

type ItemValues = Partial<Record<string, unknown>> & { id?: string; version?: number };
/** All the fields of an item, for a new one and for changes. */
export function ItemForm({ item, categories }: { item?: ItemValues; categories: { id: string; name: string; isActive: boolean }[] }) {
  const v = (name: string, start = "") => String(item?.[name] ?? start);
  return (
    <ActionForm keep action={saveItem} submit={item ? "Save changes" : "Add item"} hidden={item ? { id: item.id!, version: item.version! } : undefined} className="flex flex-col items-start gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <TextField label="Name" name="name" required maxLength={120} defaultValue={v("name")} className="w-72 max-w-full" />
        <TextField label="Code" name="code" required maxLength={20} defaultValue={v("code")} className="w-32" />
        <TextField label="Unit counted in" name="unit" required maxLength={20} defaultValue={v("unit")} placeholder="tablet" className="w-32" />
        <SelectField label="Category" name="categoryId" defaultValue={v("categoryId")}><option value="">None</option>{categories.filter((c) => c.isActive || c.id === item?.categoryId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</SelectField>
        <TextField label="Generic name" name="genericName" maxLength={120} defaultValue={v("genericName")} />
        <TextField label="Strength" name="strength" maxLength={40} defaultValue={v("strength")} placeholder="500 mg" className="w-32" />
        <TextField label="Form" name="form" maxLength={40} defaultValue={v("form")} placeholder="Tablet" className="w-32" />
        <SelectField label="Schedule" name="schedule" defaultValue={v("schedule", "NONE")}>{Object.entries(SCHEDULE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>
        <TextField label="Tax %" name="taxPercent" inputMode="decimal" defaultValue={v("taxPercent", "0")} className="w-20" />
        <TextField label="Minimum in the branch" name="minimumQuantity" inputMode="decimal" defaultValue={v("minimumQuantity", "0")} className="w-28" />
        <TextField label="Units in a pack" name="packSize" inputMode="numeric" defaultValue={v("packSize", "1")} className="w-24" />
        <TextField label="HSN" name="hsn" maxLength={12} defaultValue={v("hsn")} className="w-28" />
        <TextField label="Maker" name="manufacturer" maxLength={120} defaultValue={v("manufacturer")} />
        <TextField label="Usual route" name="defaultRoute" maxLength={40} defaultValue={v("defaultRoute")} className="w-32" />
        <TextField label="Usual dose unit" name="defaultDoseUnit" maxLength={20} defaultValue={v("defaultDoseUnit")} className="w-32" />
        {item && <SelectField label="In use" name="isActive" defaultValue={v("isActive")}><option value="true">Yes</option><option value="false">Switched off</option></SelectField>}
      </div>
      <fieldset className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        <legend className="mb-1 font-medium">Handling</legend>
        {ITEM_FLAGS.map(([flag, label]) => <label key={flag} className="flex items-center gap-2"><input type="checkbox" name={flag} defaultChecked={item ? !!item[flag] : ["isMedicine", "isSellable", "hasExpiry", "discountAllowed"].includes(flag)} /> {label}</label>)}
      </fieldset>
    </ActionForm>
  );
}
