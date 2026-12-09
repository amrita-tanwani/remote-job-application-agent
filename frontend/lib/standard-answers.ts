/**
 * Saved answers to questions most employers ask. Keys and question texts
 * match backend/services/answer_profile_service.py.
 */

export type StandardKey = "location_timezone" | "salary" | "notice_period" | "referral_source"
export type StandardAnswers = Partial<Record<StandardKey, string>>

export const STANDARD_QUESTIONS: Record<StandardKey, string> = {
  location_timezone: "Where are you based, and which time zone do you work in?",
  salary: "What are your salary expectations?",
  notice_period: "When can you start / what is your notice period?",
  referral_source: "How did you hear about us / this job?",
}

export const STANDARD_LABELS: Record<StandardKey, string> = {
  location_timezone: "Location and time zone",
  salary: "Salary expectations",
  notice_period: "Notice period / start date",
  referral_source: "How you heard about the job",
}

/** Draft question text -> key (only the ones drafts ask). */
export const KEY_FOR_QUESTION: Record<string, StandardKey> = {
  [STANDARD_QUESTIONS.location_timezone]: "location_timezone",
  [STANDARD_QUESTIONS.salary]: "salary",
  [STANDARD_QUESTIONS.notice_period]: "notice_period",
}

export const TIME_ZONES: { offset: number; label: string }[] = [
  { offset: -480, label: "UTC-8 (US Pacific)" },
  { offset: -420, label: "UTC-7 (US Mountain)" },
  { offset: -360, label: "UTC-6 (US Central)" },
  { offset: -300, label: "UTC-5 (US Eastern)" },
  { offset: -180, label: "UTC-3 (Brazil, Argentina)" },
  { offset: 0, label: "UTC+0 (UK, Portugal)" },
  { offset: 60, label: "UTC+1 (Central Europe, Nigeria)" },
  { offset: 120, label: "UTC+2 (Eastern Europe, Egypt, South Africa)" },
  { offset: 180, label: "UTC+3 (Turkey, Saudi Arabia, Kenya)" },
  { offset: 240, label: "UTC+4 (UAE)" },
  { offset: 300, label: "UTC+5 (Pakistan)" },
  { offset: 330, label: "UTC+5:30 (India, Sri Lanka)" },
  { offset: 360, label: "UTC+6 (Bangladesh)" },
  { offset: 420, label: "UTC+7 (Vietnam, Thailand, Indonesia)" },
  { offset: 480, label: "UTC+8 (Philippines, Singapore, China)" },
  { offset: 540, label: "UTC+9 (Japan, Korea)" },
  { offset: 600, label: "UTC+10 (Eastern Australia)" },
  { offset: 720, label: "UTC+12 (New Zealand)" },
]

export function browserTimeZone() {
  if (typeof Date === "undefined") return null
  const offset = -new Date().getTimezoneOffset()
  return TIME_ZONES.find((z) => z.offset === offset)?.label ?? null
}

/** Ready-made answers for a question. */
export function optionsFor(key: StandardKey, location?: string | null): string[] {
  switch (key) {
    case "location_timezone": {
      const place = location?.trim()
      return TIME_ZONES.map((z) => (place ? `Based in ${place}; time zone ${z.label}` : `Time zone ${z.label}`))
    }
    case "salary":
      return [
        "Open to discussion, depending on the role and total compensation",
        "USD 1,000-2,000 per month",
        "USD 2,000-3,000 per month",
        "USD 3,000-4,000 per month",
        "USD 4,000-5,000 per month",
        "USD 5,000+ per month",
      ]
    case "notice_period":
      return ["Immediately", "Within 1 week", "2 weeks' notice", "1 month's notice", "2 months' notice"]
    case "referral_source":
      return ["Job board", "LinkedIn", "Company website", "Referral from a friend or colleague"]
  }
}

/** The option that suits this browser's time zone, if any. */
export function suggestedOption(key: StandardKey, location?: string | null) {
  if (key !== "location_timezone") return null
  const zone = browserTimeZone()
  return zone ? optionsFor(key, location).find((o) => o.endsWith(zone)) ?? null : null
}
