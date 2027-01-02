import { normShift } from "@/lib/shift-resources";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";

/** my_workday(): who the signed-in person is for self-attendance and whether they self-attend. */
export type MyWorkday = {
  candidate_id?: string;
  full_name?: string;
  role_key?: string | null;
  is_office?: boolean;
  /** Active, enabled, My Attendance access and actually self-attends (office staff / punched in 30 days). */
  eligible: boolean;
  /** False on Sundays and public holidays for office staff; guards always true. */
  workday?: boolean;
  shift_hours?: number;
  shift_by_unit?: Record<string, number>;
  late_after?: string | null;
  today?: string;
  server_now: string;
};

export const MY_WORKDAY_KEY = ["my-workday"] as const;

export function useMyWorkday(enabled = true) {
  const session = useHasSupabaseSession();
  return useQuery({
    queryKey: MY_WORKDAY_KEY,
    enabled: enabled && session,
    staleTime: 5 * 60_000,
    // A failed first read would hide Start duty: keep trying.
    refetchInterval: (q) => (q.state.data ? 30 * 60_000 : 15_000),
    queryFn: async () => {
      const sentAt = Date.now();
      const { data, error } = await supabase.rpc("my_workday" as never);
      if (error) throw error;
      const wd = data as unknown as MyWorkday;
      const receivedAt = Date.now();
      // Server clock offset, so the timer is right even when the device clock is not.
      const serverMs = new Date(wd.server_now).getTime();
      const skewMs = Number.isFinite(serverMs) ? serverMs - (sentAt + receivedAt) / 2 : 0;
      return { ...wd, skewMs: Math.abs(skewMs) > 5_000 ? skewMs : 0 };
    },
  });
}

/** Shift hours for a punch: the posting at the punch's unit, else the person's default. */
export function shiftHoursForPunch(wd: MyWorkday | null | undefined, unitId: string | null | undefined): number {
  const byUnit = unitId ? wd?.shift_by_unit?.[unitId] : undefined;
  const hours = Number(byUnit ?? wd?.shift_hours ?? 8);
  return normShift(hours, 8);
}

/** Current time (server-corrected), re-rendering every `intervalMs` while `active`. */
export function useNow(active: boolean, skewMs = 0, intervalMs = 1_000): number {
  const [now, setNow] = useState(() => Date.now() + skewMs);
  useEffect(() => {
    setNow(Date.now() + skewMs);
    if (!active) return;
    const t = setInterval(() => setNow(Date.now() + skewMs), intervalMs);
    return () => clearInterval(t);
  }, [active, skewMs, intervalMs]);
  return now;
}
