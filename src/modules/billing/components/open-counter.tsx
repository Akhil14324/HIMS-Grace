import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";

import * as actions from "../actions";

export function OpenCounterForm({ branchId }: { branchId: string }) {
  return (
    <ActionForm keep action={actions.openCounter} hidden={{ branchId }} submit="Open my counter">
      <TextField label="Counter" name="counter" required maxLength={40} placeholder="Counter 1" className="w-36" />
      <TextField label="Opening cash (₹)" name="openingCash" inputMode="decimal" required defaultValue="0" className="w-32" />
    </ActionForm>
  );
}
