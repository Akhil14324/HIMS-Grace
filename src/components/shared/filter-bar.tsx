import { SelectField, TextField } from "@/components/shared/fields";
import { Button } from "@/components/ui/button";

export interface Filter {
  q: string;
  status: string;
}

export function readFilter(params: Record<string, string | string[] | undefined>): Filter {
  const one = (name: string) => (typeof params[name] === "string" ? params[name] : "");
  return { q: one("q").trim(), status: one("status") };
}

export function matches(filter: Filter, isActive: boolean, ...values: string[]): boolean {
  if (filter.status === "active" && !isActive) return false;
  if (filter.status === "off" && isActive) return false;
  return !filter.q || values.join(" ").toLowerCase().includes(filter.q.toLowerCase());
}

/** A plain GET form, so a filtered list can be refreshed and bookmarked. */
export function FilterBar({ filter, label, hidden }: { filter: Filter; label: string; hidden?: Record<string, string> }) {
  return (
    <form className="flex flex-wrap items-end gap-2">
      {Object.entries(hidden ?? {}).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <TextField label={label} name="q" defaultValue={filter.q} />
      <SelectField label="Status" name="status" defaultValue={filter.status}>
        <option value="">All</option>
        <option value="active">Switched on</option>
        <option value="off">Switched off</option>
      </SelectField>
      <Button type="submit" size="sm" variant="outline">Apply</Button>
    </form>
  );
}
