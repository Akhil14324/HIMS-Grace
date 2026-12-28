/** Parts shared by the quality screens and the ward. */
import { randomUUID } from "node:crypto";

import { ActionForm } from "@/components/shared/action-form";
import { CheckField } from "@/components/shared/admin";
import { SelectField, TextField } from "@/components/shared/fields";
import { AreaField, Labels, Links, row } from "@/components/shared/sections";

import { reportInfection } from "../actions";
import { INFECTION_LABEL } from "../policy";

export const QUALITY_ROLES = "Quality is open to the Quality Officer, the Hospital Admin, doctors and nurses.";
export const QualityNav = ({ keeps }: { keeps: boolean }) => <Links label="Quality" links={[["/operations/quality", "Infections"], ["/operations/quality/exposures", "Staff exposed"], ["/operations/quality/audits", "Audits"], keeps && ["/reports/infections", "Reports"]]} />;

const at = (d: Date | null | undefined) => d?.toISOString().slice(0, 10) ?? "";
interface Of { kind: string; onsetOn: Date; organism: string | null; multiResistant: boolean; isolation: boolean; details: string; notifiable: boolean; authorityToldOn: Date | null; authorityReference: string | null }
export const InfectionFields = ({ of, today }: { of?: Of; today: string }) => (
  <>
    <SelectField label="Kind" name="kind" required defaultValue={of?.kind ?? ""}><option value="" disabled>Choose…</option><Labels of={INFECTION_LABEL} /></SelectField>
    <TextField label="Began on" name="onsetOn" type="date" max={today} required defaultValue={of ? at(of.onsetOn) : today} className="w-40" /><TextField label="Germ found" name="organism" maxLength={200} defaultValue={of?.organism ?? ""} />
    <CheckField label="Resistant to several antibiotics" name="multiResistant" defaultChecked={of?.multiResistant} /><CheckField label="Nurse apart from others" name="isolation" defaultChecked={of?.isolation} /><CheckField label="Must be reported to the health authority" name="notifiable" defaultChecked={of?.notifiable} />
    {of && <><TextField label="Authority told on" name="authorityToldOn" type="date" max={today} defaultValue={at(of.authorityToldOn)} className="w-40" /><TextField label="Their reference" name="authorityReference" maxLength={100} defaultValue={of.authorityReference ?? ""} /></>}
    <AreaField label="Details" name="details" required defaultValue={of?.details} />
  </>
);
export const InfectionForm = ({ branchId, admissionId, today }: { branchId: string; admissionId?: string; today: string }) => (
  <ActionForm action={reportInfection} hidden={{ branchId, requestKey: randomUUID(), ...(admissionId ? { admissionId } : {}) }} submit="Report infection" keep="until-saved" className={row}>
    {!admissionId && <TextField label="Patient ID" name="uhid" required maxLength={40} />}<InfectionFields today={today} />
  </ActionForm>
);
