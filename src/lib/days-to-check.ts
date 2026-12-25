/** Days a guard should ask about now, before pay day, from the month already on screen. */
type Day = { date: string; status: string; missed_logout: boolean; check_in_at: string | null; check_out_at: string | null };
export type DayToCheck<T> = { day: T; why: "not_ended" | "not_counted" };

export function daysToCheck<T extends Day>(days: readonly T[], today: string): DayToCheck<T>[] {
  return days
    .filter((d) => d.date < today)
    .flatMap((day): DayToCheck<T>[] => {
      // A night duty still running is "on duty", not a mistake.
      if (day.status === "on_duty") return [];
      const counted = ["present", "half_day", "leave", "off"].includes(day.status);
      if (day.missed_logout && !counted) return [{ day, why: "not_ended" }];
      if (day.check_in_at && day.check_out_at && !counted) return [{ day, why: "not_counted" }];
      return [];
    })
    .sort((a, b) => b.day.date.localeCompare(a.day.date));
}
