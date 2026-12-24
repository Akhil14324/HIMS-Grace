import Link from "next/link";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Badge } from "@/components/ui/badge";

import * as actions from "../actions";

interface Row {
  id: string;
  code: string;
  name: string;
  type: string;
  isActive: boolean;
}

/** One branch's departments, each switched on or off for that branch. */
export function DepartmentList({ departments }: { departments: Row[] }) {
  return (
    <ul className="max-h-[32rem] divide-y overflow-y-auto" aria-label="Departments">
      {departments.map((d) => (
        <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <span className="flex flex-wrap items-center gap-2">
            <Link className="underline" href={`/administration/departments/${d.id}`}>{d.name}</Link>
            <span className="text-muted-foreground">{d.code} · {d.type.toLowerCase()}</span>
            {!d.isActive && <Badge variant="outline">Switched off</Badge>}
          </span>
          <ActionForm action={actions.setDepartmentActive} hidden={{ id: d.id, active: String(!d.isActive) }} submit={d.isActive ? "Switch off" : "Switch on"} variant="outline" />
        </li>
      ))}
    </ul>
  );
}

export function AddDepartment({ branchId, types }: { branchId: string; types: string[] }) {
  return (
    <ActionForm key={branchId} action={actions.createDepartment} hidden={{ branchId }} submit="Add department">
      <TextField label="Department code" name="code" required maxLength={20} />
      <TextField label="Department name" name="name" required maxLength={120} />
      <SelectField label="Type" name="type">
        {types.map((t) => <option key={t} value={t}>{t.toLowerCase()}</option>)}
      </SelectField>
    </ActionForm>
  );
}
