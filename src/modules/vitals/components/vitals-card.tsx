import { ActionForm } from "@/components/shared/action-form";
import { TextField } from "@/components/shared/fields";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { dateTimeIn } from "@/modules/appointments/policy";

import { recordVitals, withdrawVitals } from "../actions";
import { bmiOf, VITALS, vitalsText, type VitalKey } from "../policy";
import type { Reading } from "../service";
import { EarlierVitals } from "./earlier";

/** The latest readings, a form for the next one, and earlier ones on a click. For any place. */
export function VitalsCard({ readings, patientId, place, path, zone, fields, mayRecord, compact = false }: {
  readings: Reading[];
  patientId: string;
  place: { encounterId: string } | { admissionId: string } | { surgeryBookingId: string };
  /** The page to refresh afterwards. */
  path: string;
  zone: string;
  fields: VitalKey[];
  mayRecord: boolean;
  /** Without the figures of the latest reading, where the page already shows them. */
  compact?: boolean;
}) {
  const latest = readings[0];
  return (
    <Card>
      <CardHeader><CardTitle>Vitals</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {!latest && <p className="text-muted-foreground">Not taken in this visit.</p>}
        {latest && !compact && (
          <div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
              {latest.systolic !== null && <Figure label="Blood pressure" value={`${latest.systolic}/${latest.diastolic}`} unit="mmHg" />}
              {fields.filter((k) => k !== "systolic" && k !== "diastolic" && latest[k] !== null).map((k) => <Figure key={k} label={VITALS[k].label} value={latest[k]!} unit={VITALS[k].unit} />)}
              {bmiOf(latest.weightKg, latest.heightCm) && <Figure label="BMI" value={bmiOf(latest.weightKg, latest.heightCm)!} unit="" />}
            </dl>
            {latest.note && <p className="mt-1">{latest.note}</p>}
          </div>
        )}
        {!!readings.length && (
          <ul className="divide-y" aria-label="Readings of this visit">
            {readings.map((r) => (
              <li key={r.id} className="py-1">
                <span className="text-muted-foreground">{dateTimeIn(r.recordedAt, zone)} · {r.by}</span>
                {r !== latest && <span className="block">{vitalsText(r)}</span>}
                {mayRecord && (
                  <details>
                    <summary className="cursor-pointer text-muted-foreground underline">Entered in error</summary>
                    <ActionForm action={withdrawVitals} hidden={{ id: r.id, path }} submit="Mark as error" variant="outline" className="mt-1 flex flex-wrap items-end gap-2">
                      <TextField label="What is wrong with it" name="reason" required maxLength={300} />
                    </ActionForm>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
        {mayRecord && (
          <details open={!latest}>
            <summary className="cursor-pointer underline">Record vitals</summary>
            <ActionForm key={latest?.id} action={recordVitals} hidden={{ ...place, path }} submit="Save vitals" keep className="mt-2 flex flex-wrap items-end gap-2">
              {fields.map((k) => (
                <TextField key={k} label={`${VITALS[k].label}${VITALS[k].unit && ` (${VITALS[k].unit})`}`} name={k} inputMode="decimal" className="w-24" maxLength={6} />
              ))}
              {fields.includes("etco2") && <TextField label="Heart rhythm" name="cardiacRhythm" className="w-32" maxLength={100} />}
              <TextField label="Remark (optional)" name="note" className="w-40" maxLength={300} />
            </ActionForm>
          </details>
        )}
        <EarlierVitals patientId={patientId} zone={zone} />
      </CardContent>
    </Card>
  );
}

const Figure = ({ label, value, unit }: { label: string; value: string | number; unit: string }) => (
  <div>
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd><span className="text-base font-semibold">{value}</span> {unit}</dd>
  </div>
);
