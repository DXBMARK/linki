export const TIMEZONES = [
  { value: "Pacific/Midway",      label: "UTC−11 — Midway Island" },
  { value: "Pacific/Honolulu",    label: "UTC−10 — Hawaii" },
  { value: "America/Anchorage",   label: "UTC−9  — Alaska" },
  { value: "America/Los_Angeles", label: "UTC−8  — Pacific Time (US)" },
  { value: "America/Denver",      label: "UTC−7  — Mountain Time (US)" },
  { value: "America/Chicago",     label: "UTC−6  — Central Time (US)" },
  { value: "America/New_York",    label: "UTC−5  — Eastern Time (US)" },
  { value: "America/Caracas",     label: "UTC−4  — Caracas, La Paz" },
  { value: "America/Sao_Paulo",   label: "UTC−3  — São Paulo, Buenos Aires" },
  { value: "America/Noronha",     label: "UTC−2  — Mid-Atlantic" },
  { value: "Atlantic/Azores",     label: "UTC−1  — Azores" },
  { value: "UTC",                 label: "UTC+0  — London (no DST)" },
  { value: "Europe/London",       label: "UTC+0/+1 — London (BST)" },
  { value: "Europe/Paris",        label: "UTC+1/+2 — Paris, Berlin, Amsterdam" },
  { value: "Europe/Helsinki",     label: "UTC+2/+3 — Helsinki, Kyiv, Tallinn" },
  { value: "Europe/Moscow",       label: "UTC+3  — Moscow, Istanbul" },
  { value: "Asia/Dubai",          label: "UTC+4  — Dubai, Abu Dhabi" },
  { value: "Asia/Karachi",        label: "UTC+5  — Karachi, Islamabad" },
  { value: "Asia/Kolkata",        label: "UTC+5:30 — India" },
  { value: "Asia/Dhaka",          label: "UTC+6  — Dhaka, Almaty" },
  { value: "Asia/Bangkok",        label: "UTC+7  — Bangkok, Jakarta, Hanoi" },
  { value: "Asia/Shanghai",       label: "UTC+8  — Beijing, Singapore, HK" },
  { value: "Asia/Tokyo",          label: "UTC+9  — Tokyo, Seoul" },
  { value: "Australia/Sydney",    label: "UTC+10/+11 — Sydney" },
  { value: "Pacific/Auckland",    label: "UTC+12/+13 — Auckland" },
];

/** The zone of this browser, so that working hours mean the hours of the person who sets them. */
export function browserZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; }
}

/** The choices with the current one always among them. A list without it shows its first entry, which is not what is saved. */
export function zoneChoices(current: string): Array<{ value: string; label: string }> {
  return !current || TIMEZONES.some(z => z.value === current) ? TIMEZONES : [{ value: current, label: current.replace(/_/g, " ") }, ...TIMEZONES];
}
