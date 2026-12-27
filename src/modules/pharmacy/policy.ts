/** Words and arithmetic of the pharmacy. Pure: the screens use it too. */
import { sharedGroup, type AllergyGroup } from "@/modules/prescribing/allergy-groups";
import { amount } from "@/modules/stores/policy";

export const FOOD = { BEFORE: "before food", AFTER: "after food", WITH: "with food", ANY: "" } as const;

interface Timing {
  doseQuantity: { toString(): string }; doseUnit: string; morning?: { toString(): string } | null; afternoon?: { toString(): string } | null; evening?: { toString(): string } | null;
  night?: { toString(): string } | null; everyHours?: number | null; whenNeeded: boolean; days?: number | null; foodTiming: keyof typeof FOOD; route: string; instructions?: string | null;
}

const list = (parts: string[]) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);

/** How to take it, in words a patient can follow. The amounts for times of day are in the dose unit. */
export function doseText(line: Timing): string {
  const times = ([["in the morning", line.morning], ["in the afternoon", line.afternoon], ["in the evening", line.evening], ["at night", line.night]] as const)
    .filter(([, n]) => Number(n ?? 0) > 0).map(([when, n]) => `${amount(n!)} ${line.doseUnit} ${when}`);
  const dose = `${amount(line.doseQuantity)} ${line.doseUnit}`;
  const how = line.whenNeeded ? `${dose} when needed${line.everyHours ? `, at least ${line.everyHours} hours apart` : ""}`
    : line.everyHours ? `${dose} ${line.everyHours === 168 ? "once a week" : `every ${line.everyHours} hours`}` : list(times) || dose;
  return [how, FOOD[line.foodTiming], line.days ? `for ${line.days} day${line.days === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ");
}

/** Never taken back: once outside, nobody can vouch for how these were kept. */
export function neverReturned(item: { keepCold: boolean; form: string | null }): string | null {
  if (item.keepCold) return "Refrigerated medicines are not taken back.";
  if (/inject|infusion|vial|ampoule/i.test(item.form ?? "")) return "Injections are not taken back.";
  return null;
}

/** An allergy to the medicine's generic name, to one of the substances in a mixture, or to its family. */
export function allergyTo<T extends { substance: string; genericName: string | null }>(allergies: T[], item: { name: string; genericName: string | null }, groups: AllergyGroup[] = []): T | undefined {
  const about = `${item.genericName ?? ""} ${item.name}`.toLowerCase();
  return allergies.find((a) => [a.genericName, a.substance].some((s) => s && s.trim().length > 2 && about.includes(s.trim().toLowerCase()))
    || !!sharedGroup([a.genericName, a.substance], [about], groups));
}
