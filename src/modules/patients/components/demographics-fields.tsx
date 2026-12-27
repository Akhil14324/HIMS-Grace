import { SelectField, TextField } from "@/components/shared/fields";

import { AGE_UNITS, OPTIONAL_FIELDS, SEXES } from "../policy";

export interface DemographicValues {
  title?: string | null; givenName?: string; familyName?: string | null; sex?: string; dateOfBirth?: Date | null; mobile?: string | null;
  noMobileReason?: string | null; email?: string | null; addressLine?: string | null; city?: string | null; mandal?: string | null; district?: string | null;
  state?: string | null; postalCode?: string | null; origin?: string | null; preferredLanguage?: string | null; isVip?: boolean;
}

/** What the hospital's settings offer and insist on. */
export interface FieldChoices {
  titles: string[];
  origins: string[];
  languages: string[];
  required: string[];
}

/** The fields shared by registration and correction. The server applies the rules. */
export function DemographicsFields({ values = {}, choices, withAge = false }: { values?: DemographicValues; choices: FieldChoices; withAge?: boolean }) {
  const label = (field: keyof typeof OPTIONAL_FIELDS) => `${OPTIONAL_FIELDS[field]}${choices.required.includes(field) ? "" : " (optional)"}`;
  const choose = (name: "title" | "origin" | "preferredLanguage", text: string, offered: string[]) => {
    const held = values[name];
    return (
      <SelectField label={text} name={name} defaultValue={held ?? ""}>
        <option value="">Not given</option>
        {/* A value taken off the list stays on the records that have it. */}
        {(held && !offered.includes(held) ? [held, ...offered] : offered).map((o) => <option key={o} value={o}>{o}</option>)}
      </SelectField>
    );
  };
  return (
    <>
      {choose("title", "Title", choices.titles)}
      <TextField label="Given name" name="givenName" maxLength={120} defaultValue={values.givenName ?? ""} />
      <TextField label={label("familyName")} name="familyName" maxLength={120} defaultValue={values.familyName ?? ""} />
      <SelectField label="Sex" name="sex" defaultValue={values.sex ?? ""}>
        <option value="">Choose</option>
        {SEXES.map((s) => <option key={s} value={s}>{s.toLowerCase()}</option>)}
      </SelectField>
      <TextField label="Date of birth" name="dateOfBirth" type="date" defaultValue={values.dateOfBirth?.toISOString().slice(0, 10) ?? ""} />
      {withAge && (
        <>
          <TextField label="or age" name="age" inputMode="numeric" maxLength={5} className="w-20" />
          <SelectField label="Age in" name="ageUnit" defaultValue="years" style={{ minWidth: "6rem" }}>{AGE_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}</SelectField>
        </>
      )}
      <TextField label="Mobile" name="mobile" inputMode="tel" maxLength={20} defaultValue={values.mobile ?? ""} />
      <TextField label="If no mobile, why" name="noMobileReason" maxLength={200} defaultValue={values.noMobileReason ?? ""} />
      <TextField label={label("email")} name="email" type="email" maxLength={200} defaultValue={values.email ?? ""} />
      <TextField label={label("addressLine")} name="addressLine" maxLength={200} defaultValue={values.addressLine ?? ""} />
      <TextField label={label("city")} name="city" maxLength={80} defaultValue={values.city ?? ""} />
      <TextField label={label("mandal")} name="mandal" maxLength={80} defaultValue={values.mandal ?? ""} />
      <TextField label={label("district")} name="district" maxLength={80} defaultValue={values.district ?? ""} />
      <TextField label={label("state")} name="state" maxLength={80} defaultValue={values.state ?? ""} />
      <TextField label={label("postalCode")} name="postalCode" maxLength={12} defaultValue={values.postalCode ?? ""} />
      {choose("preferredLanguage", "Preferred language", choices.languages)}
      {choose("origin", "How the patient came", choices.origins)}
      <label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" name="isVip" className="size-4" defaultChecked={values.isVip} /> VIP</label>
    </>
  );
}
