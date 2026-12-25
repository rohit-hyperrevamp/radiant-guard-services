import { indiaToday } from "@/lib/asset-issues";

/** The day a saved date or date-time falls on in India (YYYY-MM-DD); null when it cannot be read. */
export function indiaDay(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : indiaToday(d);
}
/** Is `today` (India, YYYY-MM-DD) this date's birthday / anniversary? */
export const sameDayOfYear = (value: string | null | undefined, today: string) => indiaDay(value)?.slice(5) === today.slice(5);
/** Full years since the date, on its anniversary. */
export const yearsOn = (value: string, today: string) => Number(today.slice(0, 4)) - Number(indiaDay(value)?.slice(0, 4) ?? today.slice(0, 4));
