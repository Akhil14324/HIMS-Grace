import { SelectField, TextField } from "@/components/shared/fields";

import { SEXES } from "../policy";

export interface DemographicValues {
  givenName?: string; familyName?: string | null; sex?: string; dateOfBirth?: Date | null; mobile?: string | null;
  noMobileReason?: string | null; email?: string | null; addressLine?: string | null; city?: string | null;
  state?: string | null; postalCode?: string | null;
}

/** The fields shared by registration and correction. The server applies the rules. */
export function DemographicsFields({ values = {}, withAge = false }: { values?: DemographicValues; withAge?: boolean }) {
  return (
    <>
      <TextField label="Given name" name="givenName" maxLength={120} defaultValue={values.givenName ?? ""} />
      <TextField label="Family name" name="familyName" maxLength={120} defaultValue={values.familyName ?? ""} />
      <SelectField label="Sex" name="sex" defaultValue={values.sex ?? ""}>
        <option value="">Choose</option>
        {SEXES.map((s) => <option key={s} value={s}>{s.toLowerCase()}</option>)}
      </SelectField>
      <TextField label="Date of birth" name="dateOfBirth" type="date" defaultValue={values.dateOfBirth?.toISOString().slice(0, 10) ?? ""} />
      {withAge && <TextField label="or age in years" name="age" inputMode="numeric" maxLength={3} />}
      <TextField label="Mobile" name="mobile" inputMode="tel" maxLength={20} defaultValue={values.mobile ?? ""} />
      <TextField label="If no mobile, why" name="noMobileReason" maxLength={200} defaultValue={values.noMobileReason ?? ""} />
      <TextField label="Email (optional)" name="email" type="email" maxLength={200} defaultValue={values.email ?? ""} />
      <TextField label="Address" name="addressLine" maxLength={200} defaultValue={values.addressLine ?? ""} />
      <TextField label="City" name="city" maxLength={80} defaultValue={values.city ?? ""} />
      <TextField label="State" name="state" maxLength={80} defaultValue={values.state ?? ""} />
      <TextField label="Postal code" name="postalCode" maxLength={12} defaultValue={values.postalCode ?? ""} />
    </>
  );
}
