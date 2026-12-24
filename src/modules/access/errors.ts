/** A problem the person can fix; its message is shown to them. */
export class Invalid extends Error {}

export function text(value: string, label: string, max = 120): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) throw new Invalid(`${label} is required (up to ${max} characters).`);
  return trimmed;
}

export function code(value: string, label = "Code"): string {
  const trimmed = value.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(trimmed)) throw new Invalid(`${label}: up to 20 letters, digits, - or _.`);
  return trimmed;
}
