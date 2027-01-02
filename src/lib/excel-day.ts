/**
 * The calendar day of a date cell read by SheetJS (`cellDates: true`). On a computer set to India time it
 * comes back 10 seconds before midnight of the day before, so the middle of the day is taken instead.
 */
export function excelDateToIso(v: Date): string {
  const d = new Date(v.getTime() + 12 * 3600_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
