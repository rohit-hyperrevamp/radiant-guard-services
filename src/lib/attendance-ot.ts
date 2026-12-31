import { roundDutyDays } from "./duty-days";

/**
 * Extra duty (OT) as it is typed and as it is saved. A person says "4 hours" or "1 duty"; the sheet stores
 * duties: hours ÷ the person's own duty length, 4 decimals. The computer sheet and the phone both save through here.
 */
export type OtUnit = "hours" | "duties";
export const otDuties = (amount: number, unit: OtUnit, shiftHours: number): number =>
  roundDutyDays(unit === "duties" ? amount : amount / (shiftHours > 0 ? shiftHours : 8));

/** Hours of a saved OT, for showing (2 decimals). */
export const otHours = (duties: number, shiftHours: number): number =>
  Math.round((Number(duties) || 0) * (shiftHours > 0 ? shiftHours : 8) * 100) / 100;

/** "4 h", "1 h 30 min", "45 min". */
export function otHoursText(hours: number): string {
  const total = Math.round((Number(hours) || 0) * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** What a person types for hours: "5", "5.5", "5,5", "5:30". Null when it is not a time between 1 minute and 24 hours. */
export function parseOtHours(text: string): number | null {
  const s = text.trim().replace(",", ".");
  const clock = /^(\d{1,2}):([0-5]?\d)$/.exec(s);
  const n = clock ? Number(clock[1]) + Number(clock[2]) / 60 : /^(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : NaN;
  return Number.isFinite(n) && n >= 1 / 60 && n <= 24 ? n : null;
}
