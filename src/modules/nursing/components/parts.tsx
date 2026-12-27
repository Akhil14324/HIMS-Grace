/** Small pieces shared by the ward's screens. */
import { ActionForm } from "@/components/shared/action-form";
import { SelectField, TextField } from "@/components/shared/fields";
import { Textarea } from "@/components/ui/textarea";

import { reportIncident } from "../actions";
import { INCIDENT_LABEL, SEVERITIES } from "../policy";

export function AreaField({ label, ...props }: { label: string } & React.ComponentProps<typeof Textarea>) {
  return <label className="flex w-full flex-col gap-1 text-sm font-medium">{label}<Textarea rows={3} maxLength={4000} className="font-normal" {...props} /></label>;
}

export const More = ({ label, open, children }: { label: React.ReactNode; open?: boolean; children: React.ReactNode }) => (
  <details open={open}><summary className="cursor-pointer text-sm underline">{label}</summary><div className="mt-2 flex flex-col gap-3">{children}</div></details>
);

export const IncidentForm = ({ hidden, now }: { hidden: Record<string, string>; now: string }) => (
  <ActionForm action={reportIncident} hidden={hidden} submit="Report incident" keep className="flex flex-wrap items-end gap-3">
    <SelectField label="What kind" name="kind" required defaultValue=""><option value="" disabled>Choose…</option>{Object.entries(INCIDENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
    <SelectField label="How serious" name="severity" required defaultValue=""><option value="" disabled>Choose…</option>{SEVERITIES.map((s) => <option key={s}>{s}</option>)}</SelectField>
    <TextField label="When it happened" name="occurredAt" type="datetime-local" required defaultValue={now} max={now} className="w-52" />
    <AreaField label="What happened" name="description" required maxLength={2000} />
    <AreaField label="What was done about it" name="actionTaken" rows={2} maxLength={1000} />
  </ActionForm>
);
