import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/min";
import { badRequest } from "./http";

/** Normalise a typed number to E.164, or throw a 400. */
export function normalizePhone(input: string, defaultCountry = "US"): string {
  const parsed = parsePhoneNumberFromString(input.trim(), defaultCountry as CountryCode);
  if (!parsed || !parsed.isValid()) throw badRequest("That doesn't look like a phone number.");
  return parsed.number;
}

export function tryNormalizePhone(input: string, defaultCountry = "US"): string | null {
  try {
    return normalizePhone(input, defaultCountry);
  } catch {
    return null;
  }
}
