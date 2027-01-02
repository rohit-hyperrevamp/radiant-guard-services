import { useQuery } from "@tanstack/react-query";
import { pollMs } from "@/lib/device-perf";
import { supabase } from "@/integrations/supabase/client";
import { ROLE_KEYS } from "@/lib/role-keys";
import { useManagerFieldOfficerScope } from "@/lib/use-manager-scope";

export type LivePunch = {
  id: string;
  candidate_id: string;
  check_in_at: string | null;
  last_lat: number | null;
  last_lng: number | null;
  last_seen_at: string | null;
  battery_pct: number | null;
  network_type: string | null;
  candidate: { full_name: string | null; employee_code: string | null } | null;
};

function today(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Field officers on duty now, for the dashboards. The map itself is `LiveMapSection`. */
export function useOperationsRadarLive(enabled = true) {
  const managerScope = useManagerFieldOfficerScope();
  // Managers only track the officers reporting to them.
  const officerIds = managerScope.isScoped ? [...managerScope.fieldOfficerIds].sort() : null;

  return useQuery({
    queryKey: ["ops-radar-live", today(), officerIds ?? "all"],
    enabled: enabled && !managerScope.isLoading,
    refetchInterval: () => pollMs(30_000),
    queryFn: async (): Promise<LivePunch[]> => {
      if (officerIds && officerIds.length === 0) return [];
      if (officerIds) {
        // Managers: one secure lookup of their own field officers live today
        // (row-by-row permission checks on check-ins are too slow for this).
        const { data, error } = await (
          supabase.rpc as unknown as (
            fn: string,
            args: Record<string, unknown>,
          ) => Promise<{ data: unknown; error: { message: string } | null }>
        )("team_live_field_officers", { _date: today() });
        if (error) throw new Error(error.message);
        return (
          (data ?? []) as Array<
            LivePunch & { full_name: string | null; employee_code: string | null }
          >
        ).map((r) => ({
          ...r,
          candidate: { full_name: r.full_name, employee_code: r.employee_code },
        }));
      }
      let q = supabase
        .from("self_attendance_punches" as never)
        .select(
          "id, candidate_id, check_in_at, last_lat, last_lng, last_seen_at, battery_pct, network_type, candidate:candidates!inner(full_name, employee_code, role_key)",
        )
        .eq("punch_date", today())
        .not("check_in_at", "is", null)
        .is("check_out_at", null)
        .eq("candidate.role_key", ROLE_KEYS.FIELD_OFFICER);
      if (officerIds) q = q.in("candidate_id", officerIds);
      const { data, error } = await q.order("last_seen_at", {
        ascending: false,
        nullsFirst: false,
      });
      if (error) throw error;
      return (data ?? []) as unknown as LivePunch[];
    },
  });
}
