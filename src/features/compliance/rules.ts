export type FacilitySubtype =
  | "clinic" | "dispensary" | "mobile_dispensary" | "medical_laboratory" | "radio_diagnostic_centre"
  | "sample_collection_centre" | "day_care_centre" | "hospital" | "nursing_home" | "maternity_home" | "sanatorium";

export type PenaltyCategory = "I" | "II" | "III" | "IV" | "V";

/** Schedule, Part A of the Bill as passed by both Houses. */
export function penaltyCategory(subtype: FacilitySubtype, beds: number): PenaltyCategory {
  switch (subtype) {
    case "medical_laboratory":
    case "radio_diagnostic_centre":
      return "II";
    case "hospital":
    case "nursing_home":
    case "maternity_home":
    case "sanatorium":
      return beds <= 30 ? "III" : beds <= 100 ? "IV" : "V";
    default:
      return "I";
  }
}

/** Schedule, Part B, serial 5(a) and 5(b), in rupees. */
export const MAX_PENALTY: Record<PenaltyCategory, { display: number; billing: number }> = {
  I: { display: 2_500, billing: 5_000 },
  II: { display: 5_000, billing: 10_000 },
  III: { display: 10_000, billing: 20_000 },
  IV: { display: 17_500, billing: 35_000 },
  V: { display: 25_000, billing: 50_000 },
};

export type RegistrationStatus = "missing" | "expired" | "renewal_due" | "valid";

const RENEWAL_WINDOW_DAYS = { provisional: 60, permanent: 183, prior_law: 183 } as const;

/** Dates are ISO calendar days, compared in India Standard Time by the caller. */
export function registrationStatus(
  registration: { kind: keyof typeof RENEWAL_WINDOW_DAYS; expires_on: string } | null,
  today: string,
): RegistrationStatus {
  if (!registration) return "missing";
  const days = Math.round((Date.parse(registration.expires_on) - Date.parse(today)) / 86_400_000);
  if (days < 0) return "expired";
  return days <= RENEWAL_WINDOW_DAYS[registration.kind] ? "renewal_due" : "valid";
}

export const todayInIndia = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
