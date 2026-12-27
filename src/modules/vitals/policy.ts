/** Which measurements there are, their units and what is believable. Pure. */
export const VITALS = {
  systolic: { label: "BP upper", unit: "mmHg", min: 1, max: 350, decimals: 0 },
  diastolic: { label: "BP lower", unit: "mmHg", min: 1, max: 250, decimals: 0 },
  pulse: { label: "Pulse", unit: "/min", min: 0, max: 350, decimals: 0 },
  spo2: { label: "SpO2", unit: "%", min: 0, max: 100, decimals: 0 },
  temperatureC: { label: "Temperature", unit: "°C", min: 20, max: 46, decimals: 1 },
  respiratoryRate: { label: "Breathing rate", unit: "/min", min: 0, max: 150, decimals: 0 },
  weightKg: { label: "Weight", unit: "kg", min: 0.2, max: 500, decimals: 1 },
  heightCm: { label: "Height", unit: "cm", min: 20, max: 260, decimals: 1 },
  painScore: { label: "Pain, 0 to 10", unit: "", min: 0, max: 10, decimals: 0 },
  etco2: { label: "End-tidal CO2", unit: "mmHg", min: 0, max: 200, decimals: 0 },
} as const;
export type VitalKey = keyof typeof VITALS;
export const VITAL_KEYS = Object.keys(VITALS) as VitalKey[];
/** For the consultation form. A ward or theatre may ask for more. */
export const OP_VITALS: VitalKey[] = ["systolic", "diastolic", "pulse", "spo2", "temperatureC", "respiratoryRate", "weightKg", "heightCm"];

export type VitalValues = Record<VitalKey, number | null> & { cardiacRhythm: string | null; note: string | null };

/** What was typed as numbers, or what is wrong with it. */
export function readVitals(typed: Partial<Record<VitalKey | "cardiacRhythm" | "note", string>>): { values: VitalValues } | { problem: string } {
  const values = { cardiacRhythm: typed.cardiacRhythm?.trim().slice(0, 100) || null, note: typed.note?.trim().slice(0, 300) || null } as VitalValues;
  for (const key of VITAL_KEYS) {
    const { label, unit, min, max, decimals } = VITALS[key];
    const text = typed[key]?.trim() ?? "";
    values[key] = null;
    if (!text) continue;
    const n = Number(text);
    if (!(decimals ? /^\d+(\.\d)?$/ : /^\d+$/).test(text) || n < min || n > max) {
      return { problem: `${label} must be ${decimals ? "a number with at most one decimal" : "a whole number"} from ${min} to ${max}${unit && ` ${unit}`}.` };
    }
    values[key] = n;
  }
  if (VITAL_KEYS.every((k) => values[k] === null) && !values.cardiacRhythm) return { problem: "Enter at least one measurement." };
  if ((values.systolic === null) !== (values.diastolic === null)) return { problem: "Enter both blood pressure numbers." };
  if (values.systolic !== null && values.diastolic! >= values.systolic) return { problem: "The upper blood pressure must be higher than the lower one." };
  return { values };
}

export const bmiOf = (weightKg: number | null, heightCm: number | null) =>
  weightKg && heightCm ? Math.round((weightKg / (heightCm / 100) ** 2) * 10) / 10 : null;

/** "BP 120/80 mmHg · Pulse 78 /min · BMI 22.5" */
export function vitalsText(v: Pick<VitalValues, VitalKey>): string {
  const parts = v.systolic !== null ? [`BP ${v.systolic}/${v.diastolic} mmHg`] : [];
  for (const key of VITAL_KEYS) {
    if (key === "systolic" || key === "diastolic" || v[key] === null) continue;
    parts.push(`${key === "painScore" ? "Pain" : VITALS[key].label} ${v[key]}${key === "painScore" ? "/10" : VITALS[key].unit === "%" || VITALS[key].unit.startsWith("/") ? VITALS[key].unit : ` ${VITALS[key].unit}`}`);
  }
  const bmi = bmiOf(v.weightKg, v.heightCm);
  if (bmi) parts.push(`BMI ${bmi}`);
  return parts.join(" · ");
}
