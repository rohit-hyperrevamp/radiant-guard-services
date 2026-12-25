// How many regular duties one month allows — for one guard (salary) or one deployed person (invoice).
// Chosen on the contract in plain words; stored as one short text so any number works.
//   designation = as each designation's Payroll / Billing days · month = every day of the month (30 / 31)
//   month-4 = days of the month minus 4 (26 / 27) · 26 = always that number
export type DutyLimit = string;
export const DUTY_LIMIT_CHOICES: { value: DutyLimit; label: string; hint: string }[] = [
  { value: "26", label: "26 duties", hint: "Always 26" },
  { value: "27", label: "27 duties", hint: "Always 27" },
  { value: "month-4", label: "26 or 27 by month", hint: "30-day month = 26, 31-day month = 27" },
  { value: "month", label: "Full month", hint: "All 30 or 31 days" },
  { value: "designation", label: "As in the designation", hint: "Uses its Payroll or Billing days" },
];

export function normalizeDutyLimit(v: unknown): DutyLimit {
  const s = String(v ?? "").trim();
  return /^(month|month-([1-9]|1\d))$/.test(s) || (/^\d{1,2}$/.test(s) && Number(s) >= 1 && Number(s) <= 62) ? s : "designation";
}

/** Regular duties for a period of `days` days; null = take the designation's own days. Never needs an attendance read. */
export function dutyLimitFor(limit: unknown, days: number): number | null {
  const s = normalizeDutyLimit(limit);
  if (s === "designation") return null;
  if (s === "month") return days;
  if (s.startsWith("month-")) return Math.max(1, days - Number(s.slice(6)));
  return Number(s);
}

export function dutyLimitLabel(limit: unknown): string {
  const s = normalizeDutyLimit(limit);
  return DUTY_LIMIT_CHOICES.find((c) => c.value === s)?.label ?? (s.startsWith("month-") ? `Days of the month minus ${s.slice(6)}` : `${s} duties`);
}
