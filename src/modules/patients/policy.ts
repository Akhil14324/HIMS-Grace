/** Registration rules (decision D7, option B). Pure, so they can be tested directly. */

export const CHILD_UNDER = 18;
export const CONSENT_STATUSES = ["GIVEN", "DECLINED", "WITHDRAWN", "UNAVAILABLE"] as const;
export const SEXES = ["FEMALE", "MALE", "OTHER", "UNKNOWN"] as const;
export const IDENTIFIER_TYPES = ["ABHA", "EXTERNAL_MRN", "OTHER"] as const;

export const AGE_UNITS = ["years", "months", "days"] as const;
/** Fields a hospital may make required besides those always asked: the registration.required setting. */
export const OPTIONAL_FIELDS = {
  familyName: "Family name", addressLine: "Address", city: "Village, town or city", mandal: "Mandal", district: "District", state: "State", postalCode: "Postal code", email: "Email",
} as const;

export interface RegistrationInput {
  title?: string;
  mandal?: string;
  district?: string;
  origin?: string;
  preferredLanguage?: string;
  isVip?: boolean;
  /** Years when not given. */
  ageUnit?: string;
  temporary: boolean;
  givenName: string;
  familyName: string;
  sex: string;
  dateOfBirth: string;
  age: string;
  mobile: string;
  noMobileReason: string;
  email: string;
  addressLine: string;
  city: string;
  state: string;
  postalCode: string;
  guardianName: string;
  guardianRelationship: string;
  guardianPhone: string;
}

export interface Demographics {
  title: string | null;
  mandal: string | null;
  district: string | null;
  origin: string | null;
  preferredLanguage: string | null;
  isVip: boolean;
  givenName: string;
  familyName: string | null;
  sex: (typeof SEXES)[number];
  dateOfBirth: Date | null;
  dobEstimated: boolean;
  mobile: string | null;
  noMobileReason: string | null;
  email: string | null;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
}

export interface Guardian {
  name: string;
  relationship: string;
  phone: string | null;
  /** They answer for the patient: for a child, or when the age is unknown. An adult's relative does not. */
  isGuardian: boolean;
}

/** Digits only, without the Indian country code; null when it is not a phone number. */
export function normaliseMobile(value: string): string | null {
  if (!/^\+?[\d\s()-]+$/.test(value.trim())) return null;
  let digits = value.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

export function ageOn(dateOfBirth: Date, now: Date): number {
  const years = now.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const before = now.getUTCMonth() - dateOfBirth.getUTCMonth() || now.getUTCDate() - dateOfBirth.getUTCDate();
  return before < 0 ? years - 1 : years;
}

/** "3 years", "5 months" or "12 days": small children are described in the unit that means something. */
export function ageText(dateOfBirth: Date, now: Date): string {
  const years = ageOn(dateOfBirth, now);
  const days = Math.floor((now.getTime() - dateOfBirth.getTime()) / 86_400_000);
  const [n, unit] = years >= 2 ? [years, "year"] : days >= 60 ? [Math.floor(days / 30.4375), "month"] : [days, "day"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** The date of birth an age points to. */
function bornBefore(now: Date, age: number, unit: string): Date {
  const [y, m, d] = [now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()];
  if (unit === "days") return new Date(Date.UTC(y, m, d - age));
  const months = unit === "months" ? age : age * 12;
  // The 31st of a shorter month is its last day.
  return new Date(Date.UTC(y, m - months, Math.min(d, new Date(Date.UTC(y, m - months + 1, 0)).getUTCDate())));
}

/**
 * Checks what was typed. A temporary record (an unidentified emergency) needs nothing, and has
 * to satisfy the full rules when it is completed. `hasGuardian` is true when one is on file.
 */
export function checkRegistration(input: RegistrationInput, now: Date, hasGuardian = false, required: string[] = []) {
  const problems: string[] = [];
  const clean = (value = "", max = 120) => value.trim().slice(0, max) || null;
  const givenName = clean(input.givenName) ?? (input.temporary ? "Unknown" : null);
  if (!givenName) problems.push("Given name is required.");

  const sex = SEXES.find((s) => s === input.sex) ?? (input.temporary ? "UNKNOWN" : undefined);
  if (!sex) problems.push("Choose the sex, including Other or Unknown.");

  let dateOfBirth: Date | null = null;
  let dobEstimated = false;
  if (input.dateOfBirth) {
    const date = new Date(`${input.dateOfBirth}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || date > now || ageOn(date, now) > 120) problems.push("Date of birth is not valid.");
    else dateOfBirth = date;
  } else if (input.age.trim()) {
    const age = Number(input.age);
    const unit = AGE_UNITS.find((u) => u === input.ageUnit) ?? "years";
    if (!Number.isInteger(age) || age < 0 || age > { years: 120, months: 1440, days: 43_800 }[unit]) problems.push("Age must be a whole number from 0 to 120 years.");
    else {
      dateOfBirth = bornBefore(now, age, unit);
      dobEstimated = true;
    }
  } else if (!input.temporary) {
    problems.push("Enter a date of birth or an age.");
  }

  const mobile = input.mobile.trim() ? normaliseMobile(input.mobile) : null;
  const noMobileReason = mobile ? null : clean(input.noMobileReason, 200);
  if (input.mobile.trim() && !mobile) problems.push("Mobile number needs at least 10 digits.");
  else if (!mobile && !noMobileReason && !input.temporary) problems.push("Enter a mobile number, or say why there is none.");

  const email = clean(input.email, 200);
  if (email && !/^\S+@\S+\.\S+$/.test(email)) problems.push("That email address does not look right.");

  let guardian: Guardian | null = null;
  const name = clean(input.guardianName);
  const relationship = clean(input.guardianRelationship, 60);
  const phone = input.guardianPhone.trim() ? normaliseMobile(input.guardianPhone) : null;
  const minor = !dateOfBirth || ageOn(dateOfBirth, now) < CHILD_UNDER;
  if (input.guardianPhone.trim() && !phone) problems.push("The guardian or relative's phone number needs at least 10 digits.");
  else if (name || relationship || phone) {
    if (name && relationship && (phone || !minor)) guardian = { name, relationship, phone, isGuardian: minor };
    else problems.push(minor ? "A guardian needs a name, a relationship and a phone number." : "A relative needs a name and a relationship.");
  }
  if (!input.temporary && !hasGuardian && !guardian && dateOfBirth && ageOn(dateOfBirth, now) < CHILD_UNDER) {
    problems.push(`A guardian is required for a patient under ${CHILD_UNDER}.`);
  }

  const demographics: Demographics = {
    title: clean(input.title, 40), mandal: clean(input.mandal, 80), district: clean(input.district, 80), origin: clean(input.origin, 40),
    preferredLanguage: clean(input.preferredLanguage, 40), isVip: input.isVip ?? false,
    givenName: givenName ?? "", familyName: clean(input.familyName), sex: sex ?? "UNKNOWN",
    dateOfBirth, dobEstimated, mobile, noMobileReason, email,
    addressLine: clean(input.addressLine, 200), city: clean(input.city, 80), state: clean(input.state, 80),
    postalCode: clean(input.postalCode, 12),
  };
  if (!input.temporary) {
    for (const [field, label] of Object.entries(OPTIONAL_FIELDS) as [keyof typeof OPTIONAL_FIELDS, string][]) {
      if (required.includes(field) && !demographics[field]) problems.push(`${label} is required here.`);
    }
  }
  return { problems, demographics, guardian };
}

/** The prefix is the registration.idPrefix setting. */
export const formatUhid = (n: number | bigint, prefix = "HSP") => `${prefix}-${String(n).padStart(6, "0")}`;
