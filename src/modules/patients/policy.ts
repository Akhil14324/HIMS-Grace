/** Registration rules (decision D7, option B). Pure, so they can be tested directly. */

export const CHILD_UNDER = 18;
export const CONSENT_STATUSES = ["GIVEN", "DECLINED", "WITHDRAWN", "UNAVAILABLE"] as const;
export const SEXES = ["FEMALE", "MALE", "OTHER", "UNKNOWN"] as const;
export const IDENTIFIER_TYPES = ["ABHA", "EXTERNAL_MRN", "OTHER"] as const;

export interface RegistrationInput {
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
  phone: string;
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

/**
 * Checks what was typed. A temporary record (an unidentified emergency) needs nothing, and has
 * to satisfy the full rules when it is completed. `hasGuardian` is true when one is on file.
 */
export function checkRegistration(input: RegistrationInput, now: Date, hasGuardian = false) {
  const problems: string[] = [];
  const clean = (value: string, max = 120) => value.trim().slice(0, max) || null;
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
    if (!Number.isInteger(age) || age < 0 || age > 120) problems.push("Age must be a whole number from 0 to 120.");
    else {
      dateOfBirth = new Date(Date.UTC(now.getUTCFullYear() - age, now.getUTCMonth(), now.getUTCDate()));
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
  if (name || relationship || input.guardianPhone.trim()) {
    if (name && relationship && phone) guardian = { name, relationship, phone };
    else problems.push("A guardian needs a name, a relationship and a phone number.");
  }
  if (!input.temporary && !hasGuardian && !guardian && dateOfBirth && ageOn(dateOfBirth, now) < CHILD_UNDER) {
    problems.push(`A guardian is required for a patient under ${CHILD_UNDER}.`);
  }

  const demographics: Demographics = {
    givenName: givenName ?? "", familyName: clean(input.familyName), sex: sex ?? "UNKNOWN",
    dateOfBirth, dobEstimated, mobile, noMobileReason, email,
    addressLine: clean(input.addressLine, 200), city: clean(input.city, 80), state: clean(input.state, 80),
    postalCode: clean(input.postalCode, 12),
  };
  return { problems, demographics, guardian };
}

export const formatUhid = (n: number | bigint) => `HSP-${String(n).padStart(6, "0")}`;
