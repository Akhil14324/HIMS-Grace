import { SelectField, TextField } from "@/components/shared/fields";

export interface PayerChoice {
  id: string;
  name: string;
  letterRequired: boolean;
}

/** Insurance or a company's cover. A payer from the list brings its prices; a typed name does not. */
export function CoverageFields({ payers, required = false }: { payers: PayerChoice[]; required?: boolean }) {
  return (
    <>
      <SelectField label="Payer" name="payerId" defaultValue="">
        <option value="">Not on the list</option>
        {payers.map((p) => <option key={p.id} value={p.id}>{p.name}{p.letterRequired ? " (letter needed)" : ""}</option>)}
      </SelectField>
      <TextField label="Insurer, if not on the list" name="payerName" maxLength={120} />
      <TextField label="TPA (optional)" name="tpaName" maxLength={120} />
      <TextField label="Policy number" name="policyNumber" maxLength={20} />
      <TextField label="Member ID" name="memberId" maxLength={60} />
      <TextField label="Relationship to holder" name="relationship" required={required} maxLength={60} defaultValue="Self" />
      <TextField label="Valid from" name="validFrom" type="date" />
      <TextField label="Valid until" name="validTo" type="date" />
      <TextField label="Letter number" name="letterNumber" maxLength={60} />
      <TextField label="Letter date" name="letterDate" type="date" />
      <TextField label="Employee name" name="employeeName" maxLength={120} />
      <TextField label="Employee number" name="employeeNumber" maxLength={60} />
    </>
  );
}
