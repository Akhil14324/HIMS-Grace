/** Small parts shared by the administration screens. */
import Link from "next/link";

import { SelectField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";

export type Params = Record<string, string | string[] | undefined>;
export const param = (params: Params, name: string) => (typeof params[name] === "string" ? params[name].trim() : "");

/** An address with some of the parameters changed; an empty one is dropped. */
export function withParams(path: string, params: Record<string, string>, change: Record<string, string | number> = {}) {
  const next = Object.entries({ ...params, ...change }).filter(([, v]) => v !== "").map(([k, v]): [string, string] => [k, String(v)]);
  return next.length ? `${path}?${new URLSearchParams(next)}` : path;
}

/** A plain GET form: what it chooses is in the address, so it survives a refresh. */
export function ChooseForm({ hidden, submit = "Show", children }: { hidden?: Record<string, string>; submit?: string; children: React.ReactNode }) {
  return (
    <form className="flex flex-wrap items-end gap-3">
      {Object.entries(hidden ?? {}).filter(([, v]) => v).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      {children}
      <Button type="submit" size="sm" variant="outline">{submit}</Button>
    </form>
  );
}

/** Nothing to choose when there is only one. */
export function HospitalField({ hospitals, value }: { hospitals: { id: string; name: string }[]; value: string }) {
  if (hospitals.length < 2) return <input type="hidden" name="hospital" value={value} />;
  return (
    <SelectField label="Hospital" name="hospital" defaultValue={value} key={value}>
      {hospitals.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
    </SelectField>
  );
}

export function CheckField({ label, ...props }: { label: string } & React.ComponentProps<"input">) {
  return <label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" className="size-4" {...props} /> {label}</label>;
}

export function Pager({ page, pages, total, noun, href }: { page: number; pages: number; total: number; noun: string; href: (page: number) => string }) {
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center gap-3 text-sm">
      {page > 1 && <Link className="underline" href={href(page - 1)}>Previous</Link>}
      <span>Page {page} of {pages} · {total.toLocaleString("en-IN")} {noun}</span>
      {page < pages && <Link className="underline" href={href(page + 1)}>Next</Link>}
    </nav>
  );
}

export const Back = () => <Link className="text-sm underline" href="/administration">All settings</Link>;
