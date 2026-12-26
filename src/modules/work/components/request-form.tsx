import { randomUUID } from "node:crypto";

import { ActionForm } from "@/components/shared/action-form";
import { SelectField } from "@/components/shared/fields";

import { requestService } from "../actions";
import { PRIORITIES } from "../policy";

export function RequestForm({ services, encounterId }: { services: { id: string; name: string }[]; encounterId: string }) {
  // A new key after each request, so a double click raises one and the next press another.
  const key = randomUUID();
  return (
    <ActionForm action={requestService} hidden={{ encounterId, key }} submit="Request service">
      <SelectField label="Service" name="serviceId" required defaultValue="">
        <option value="" disabled>Choose…</option>
        {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </SelectField>
      <SelectField label="Priority" name="priority" defaultValue="ROUTINE">
        {PRIORITIES.map((p) => <option key={p} value={p}>{p.charAt(0) + p.slice(1).toLowerCase()}</option>)}
      </SelectField>
    </ActionForm>
  );
}
