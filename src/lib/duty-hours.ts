import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { isDutyHours } from "@/lib/shift-resources";

/** Same key as Control Center → Duty Types, so adding a length there refreshes every picker. */
export const DUTY_TYPES_KEY = ["admin", "duties"] as const;

/** Standard lengths always offered, even before Duty Types loads. */
export const STANDARD_DUTY_HOURS = [8, 12] as const;

/**
 * Duty lengths (whole hours, 1–24) to offer in shift pickers: every enabled
 * Duty Type plus the standard 8 / 12, plus any `current` value already saved
 * on the record, so an existing role never loses its length.
 */
export function dutyHoursOptions(dutyHours: readonly number[], current?: unknown): number[] {
  const set = new Set<number>(STANDARD_DUTY_HOURS);
  for (const h of dutyHours) if (isDutyHours(h)) set.add(Number(h));
  if (isDutyHours(current)) set.add(Number(current));
  return Array.from(set).sort((a, b) => a - b);
}

/** Enabled Duty Types' hours (Control Center → Duty Types). */
export function useDutyHours(): number[] {
  const session = useHasSupabaseSession();
  const { data = [] } = useQuery({
    queryKey: [...DUTY_TYPES_KEY, "hours"],
    enabled: session,
    staleTime: 10 * 60_000,
    queryFn: async (): Promise<number[]> => {
      const { data, error } = await supabase.from("duties" as never).select("hours,enabled");
      if (error) throw error;
      return ((data ?? []) as unknown as { hours: number | null; enabled: boolean | null }[])
        .filter((r) => r.enabled !== false && isDutyHours(r.hours))
        .map((r) => Number(r.hours));
    },
  });
  return data;
}

/** Picker options for a shift select: Duty Types + standard + the saved value. */
export function useDutyHoursOptions(current?: unknown): number[] {
  return dutyHoursOptions(useDutyHours(), current);
}
